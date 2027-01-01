import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import {
  applyStagingUpgrade,
  assertNonSyntheticTarget,
  bootstrapStagingDatabase,
  DEFAULT_BASELINE_PATH,
  DEFAULT_GUARDS_PATH,
  DEFAULT_ROLES_PATH,
  diffDatabaseCatalog,
  sha256Hex,
  STAGING_ADVISORY_LOCK_KEY,
} from './staging/bootstrap.mjs';
import {
  containsSyntheticDatabase,
  createSchemaCompatibleReadiness,
  databaseIdentityGuardSql,
  isReleaseProfile,
  SCHEMA_COMPATIBILITY,
  validateRuntimeConfig,
} from '../packages/platform/runtime-config.mjs';
import { isNonLocalRuntimeMode } from '../packages/platform/http-middleware.mjs';
import { resolvePgConnectionConfig } from '../packages/platform/db-pools.mjs';
import { postgresAuth } from '../packages/identity/postgres-auth.mjs';
import { postgresProfile } from '../packages/profile/postgres-profile.mjs';
import { postgresHiring } from '../packages/hiring/postgres-hiring.mjs';
import { postgresOpportunities } from '../packages/opportunities/postgres-opportunities.mjs';
import { sweepExpiredPolls } from '../packages/community/scheduled-post-worker.mjs';
import { processNextUpload } from '../packages/uploads/postgres-worker.mjs';
import { processNextRichMedia } from '../packages/uploads/media-worker.mjs';
import { processNextPodcastIngest } from '../packages/events/podcast-ingest-worker.mjs';
import { processNextComplianceJob } from '../packages/moderation/compliance-worker.mjs';
import { processNextWebPushDelivery } from '../packages/moderation/web-push-worker.mjs';
import { processNextWebhookDelivery } from '../packages/moderation/webhook-worker.mjs';
import { syncSafeLinkCursor } from '../packages/platform/safelink-worker.mjs';
import { processNextRelMeLink } from '../packages/profile/rel-me-worker.mjs';
import { createHash, randomBytes } from 'node:crypto';

const PG_BIN = process.env.PG_BIN || '';
const PYTHON = process.env.STUDIO_PYTHON || 'python';

function makeDisposableCluster(t, label) {
  const root = mkdtempSync(join(tmpdir(), `mf-j20-${label}-`));
  const data = join(root, 'data');

  function run(program, args, input = '') {
    const opts = {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 50 * 1024 * 1024,
      ...(program === 'pg_ctl' ? { stdio: 'ignore' } : { input }),
      env: { ...process.env, LC_ALL: 'C', PGDATA: data },
    };
    let res = spawnSync(join(PG_BIN, program), args, opts);
    if (
      process.platform === 'win32' &&
      program === 'postgres' &&
      res.stderr?.includes('administrative permissions')
    ) {
      res = spawnSync(
        PYTHON,
        ['-B', join(process.cwd(), 'db/standalone-windows.py'), join(PG_BIN, 'postgres.exe'), ...args],
        opts,
      );
    }
    if (res.error) throw res.error;
    assert.equal(res.status, 0, `${program} failed: ${res.stderr}`);
    return res;
  }

  run('initdb', ['-D', data, '-U', 'mf_bootstrap', '--no-locale', '-E', 'UTF8', '--auth=reject', '--no-sync', '-c', 'listen_addresses=']);

  function singleSql(db, command) {
    const res = run(
      'postgres',
      ['--single', '-j', '-D', data, '-c', 'log_error_verbosity=verbose', db],
      command.trim().replace(/\r?\n\s*\r?\n/g, '\n') + '\n\n',
    );
    const errors = Array.from((res.stderr || '').matchAll(/(?:ERROR|FATAL|PANIC):\s+(\w+):\s*(.*)/g), m => `${m[1]}: ${m[2]}`);
    assert.deepEqual(errors, [], `Single-user SQL errors in ${db}: ${errors.join('; ')}`);
    return res.stdout;
  }

  let port = null;
  async function startTcp(hbaLines) {
    writeFileSync(join(data, 'pg_hba.conf'), hbaLines.join('\n') + '\n');
    const srv = createServer().listen(0, '127.0.0.1');
    await once(srv, 'listening');
    port = srv.address().port;
    await new Promise(resolve => srv.close(resolve));
    run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
    return port;
  }

  function stopTcp() {
    if (existsSync(join(data, 'postmaster.pid'))) {
      run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
    }
  }

  t.after(() => {
    stopTcp();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  return {
    root,
    data,
    run,
    singleSql,
    startTcp,
    stopTcp,
    getPort: () => port,
    makePool: (database, user) => new Pool({ host: '127.0.0.1', port, database, user, ssl: false, max: 4 }),
  };
}

function advanceOrdinaryOids(cluster, db) {
  cluster.singleSql(
    db,
    `DO $bootstrap$
     BEGIN
       FOR attempt IN 1..16384 LOOP
         CREATE TEMP SEQUENCE oid_probe;
         IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
         DROP SEQUENCE pg_temp.oid_probe;
       END LOOP;
       RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
     END $bootstrap$;`,
  );
}

test('J20 unit guards: release profiles strictly forbid manfund_synthetic while local preserves guard', () => {
  assert.throws(
    () => assertNonSyntheticTarget({ database: 'manfund_synthetic', environment: 'staging' }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING/,
  );
  assert.throws(
    () => assertNonSyntheticTarget({
      database: 'manfund_staging',
      connectionString: 'postgres://mf_auth@db:5432/manfund_synthetic',
      environment: 'staging',
    }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING_URL/,
  );
  assert.throws(
    () => assertNonSyntheticTarget({
      database: 'manfund_staging',
      environment: 'staging',
      storageRoot: 'C:\\Users\\Admin\\AppData\\Local\\MAN-FUND\\local-db',
    }),
    /SAVED_LOCAL_DB_FORBIDDEN_IN_STAGING/,
  );
  assert.throws(
    () => assertNonSyntheticTarget({ database: 'manfund_staging', environment: 'local-synthetic' }),
    /INVALID_STAGING_ENVIRONMENT/,
  );
  assert.deepEqual(
    assertNonSyntheticTarget({ database: 'manfund_staging', environment: 'staging' }),
    { database: 'manfund_staging', environment: 'staging' },
  );

  // runtime-config.mjs & db-pools.mjs
  assert.equal(databaseIdentityGuardSql({ MANFUND_ENV: 'local-synthetic' }), "current_database()='manfund_synthetic'");
  assert.equal(
    databaseIdentityGuardSql({ MANFUND_ENV: 'local-synthetic' }, { spaced: true }),
    "current_database() = 'manfund_synthetic'",
  );
  assert.equal(
    databaseIdentityGuardSql({ MANFUND_ENV: 'staging' }),
    "current_database() <> 'manfund_synthetic' AND mf_meta.is_release_database()",
  );

  assert.equal(
    validateRuntimeConfig({
      MANFUND_ENV: 'staging',
      DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_synthetic',
      OIDC_COOKIE_SECRET: 'x'.repeat(32),
      MANFUND_PUBLIC_ORIGIN: 'https://staging.manfund.invalid',
    }).errors.includes('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE'),
    true,
  );

  assert.throws(
    () => resolvePgConnectionConfig({
      role: 'api',
      env: { MANFUND_ENV: 'staging', PGHOST: 'db.internal', PGPORT: '5432' },
    }),
    /PG_DATABASE_REQUIRED_NON_LOCAL/,
  );
  assert.throws(
    () => resolvePgConnectionConfig({
      role: 'api',
      env: { MANFUND_ENV: 'staging', DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_synthetic?sslmode=require' },
    }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE/,
  );

  // Regression tests for Bugs B, C, D (release mode parity, encoded URLs, secondary DB vars, override bypass)
  for (const rel of ['staging', 'pilot', 'production', 'live', 'prod']) {
    assert.equal(isNonLocalRuntimeMode({ MANFUND_ENV: rel }), true, `isNonLocalRuntimeMode must treat MANFUND_ENV=${rel} as non-local`);
    assert.equal(isNonLocalRuntimeMode({ MANFUND_MODE: rel }), true, `isNonLocalRuntimeMode must treat MANFUND_MODE=${rel} as non-local`);
    assert.throws(
      () => resolvePgConnectionConfig({
        role: 'api',
        env: { MANFUND_ENV: rel, DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_release?sslmode=disable' },
      }),
      /PG_TLS_REQUIRED_NON_LOCAL/,
      `MANFUND_ENV=${rel} must reject sslmode=disable`,
    );
    assert.throws(
      () => resolvePgConnectionConfig({
        role: 'api',
        env: { MANFUND_ENV: rel, PGHOST: 'db.internal', PGPORT: '5432' },
      }),
      /PG_DATABASE_REQUIRED_NON_LOCAL/,
      `MANFUND_ENV=${rel} must require explicit DB name`,
    );
  }

  assert.equal(containsSyntheticDatabase('postgres://mf_auth@db.internal:5432/manfund_%73ynthetic'), true);
  assert.equal(containsSyntheticDatabase('postgres://mf_auth@db.internal:5432/manfund_staging?dbname=manfund_synthetic'), true);
  assert.equal(containsSyntheticDatabase('MANFUND_SYNTHETIC'), true);
  assert.equal(containsSyntheticDatabase('postgres://mf_auth@db.internal:5432/manfund_staging'), false);

  assert.equal(
    validateRuntimeConfig({
      MANFUND_ENV: 'staging',
      DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_%73ynthetic',
      OIDC_COOKIE_SECRET: 'x'.repeat(32),
      MANFUND_PUBLIC_ORIGIN: 'https://staging.manfund.invalid',
    }).errors.includes('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE'),
    true,
  );
  for (const key of ['WORKER_DATABASE_URL', 'DATABASE_READ_URL', 'PG_READ_URL', 'PGDATABASE', 'API_PG_DATABASE', 'WORKER_PG_DATABASE', 'PG_READ_DATABASE']) {
    const val = key.includes('URL') ? 'postgres://mf_processor@db.internal:5432/manfund_synthetic' : 'manfund_synthetic';
    const rep = validateRuntimeConfig({
      MANFUND_ENV: 'staging',
      DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_staging',
      [key]: val,
      OIDC_COOKIE_SECRET: 'x'.repeat(32),
      MANFUND_PUBLIC_ORIGIN: 'https://staging.manfund.invalid',
    });
    assert.equal(rep.errors.includes('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE'), true, `${key} must trigger SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE`);
  }

  // Conflicting MANFUND_ENV / MANFUND_MODE must fail closed to release mode and report error
  assert.equal(isReleaseProfile({ MANFUND_ENV: 'local-synthetic', MANFUND_MODE: 'staging' }), true);
  assert.equal(
    validateRuntimeConfig({
      MANFUND_ENV: 'local-synthetic',
      MANFUND_MODE: 'staging',
      DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_staging',
      OIDC_COOKIE_SECRET: 'x'.repeat(32),
      MANFUND_PUBLIC_ORIGIN: 'https://staging.manfund.invalid',
    }).errors.includes('CONFLICTING_RUNTIME_PROFILE'),
    true,
  );

  // overrides.database must NOT mask a synthetic DATABASE_URL
  assert.throws(
    () => resolvePgConnectionConfig({
      role: 'api',
      env: { MANFUND_ENV: 'staging', DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_synthetic?sslmode=require' },
      overrides: { database: 'manfund_staging' },
    }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE/,
  );

  // URL-encoded synthetic DB name rejected by assertNonSyntheticTarget
  assert.throws(
    () => assertNonSyntheticTarget({
      database: 'manfund_staging',
      connectionString: 'postgres://mf_auth@db:5432/manfund_%73ynthetic',
      environment: 'staging',
    }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING_URL/,
  );
  assert.throws(
    () => assertNonSyntheticTarget({ database: 'MANFUND_SYNTHETIC', environment: 'staging' }),
    /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING/,
  );
});

test('J20 PG19 full drill: empty manfund_staging bootstrap, catalog diff, upgrade/rollback, readiness, backup/restore, and auth/realtime/domain smoke', async (t) => {
  assert.ok(PG_BIN, 'PG_BIN must be set to PostgreSQL 19 bin directory');

  // --- Cluster 1: Intended synthetic v66 reference (without synthetic.sql rows) ---
  const refCluster = makeDisposableCluster(t, 'ref');
  refCluster.singleSql('postgres', 'CREATE DATABASE manfund_synthetic;');
  advanceOrdinaryOids(refCluster, 'manfund_synthetic');
  const migFiles = readdirSync(join(process.cwd(), 'db/migrations'))
    .filter(f => f.endsWith('.sql') && f <= '0066_reassessment_fixes.sql')
    .sort();
  assert.equal(migFiles.length, 66, 'Expected 66 historical migrations 0001..0066 for baseline-v66 parity');
  for (const f of migFiles) {
    refCluster.singleSql('manfund_synthetic', readFileSync(join(process.cwd(), 'db/migrations', f), 'utf8'));
  }
  // Apply exact local-postgres.mjs role grants to reference DB for catalog parity diff
  const localSrc = readFileSync(join(process.cwd(), 'db/local-postgres.mjs'), 'utf8');
  const authMatch = localSrc.match(/sql\(`(\s*CREATE ROLE mf_auth[\s\S]*?)`\);/);
  const procMatch = localSrc.match(/sql\(`(CREATE ROLE mf_processor[\s\S]*?)`\);/);
  assert.ok(authMatch && procMatch, 'Expected role grant blocks in db/local-postgres.mjs');
  const v66AuthSql = authMatch[1]
    .replace(/^\s*GRANT EXECUTE ON FUNCTION mf_opportunities\.submit_project_verification\(.*$/gm, '')
    .replace(/^\s*GRANT EXECUTE ON FUNCTION mf_hiring\.can_view_offer\(.*$/gm, '')
    .replace(/^\s*GRANT SELECT \(decision_reason\) ON TABLE mf_hiring\.application TO mf_auth;\s*$/gm, '')
    .replace(/^\s*GRANT SELECT ON TABLE mf_hiring\.application_decision_event TO mf_auth;\s*$/gm, '')
    .replace(/^\s*GRANT SELECT, INSERT, UPDATE\(revoked_at, revoked_by, revocation_reason\) ON TABLE mf_hiring\.data_sharing_consent TO mf_auth;\s*$/gm, '')
    .replace(/^\s*GRANT EXECUTE ON FUNCTION mf_hiring\.can_decide_application\(.*$/gm, '')
    .replace(/^\s*mf_engagements\.get_project_title_for_party\(uuid\),\s*$/gm, '')
    .replace(/^\s*mf_community\.can_follow_account\(uuid, uuid\),\s*$/gm, '');
  refCluster.singleSql('manfund_synthetic', 'CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;');
  refCluster.singleSql('manfund_synthetic', v66AuthSql);
  refCluster.singleSql('manfund_synthetic', procMatch[1]);
  await refCluster.startTcp(['host all all 127.0.0.1/32 trust']);

  // --- Cluster 2: Target staging cluster with empty manfund_staging + synthetic DBs (including uppercase) ---
  const stgCluster = makeDisposableCluster(t, 'stg');
  stgCluster.singleSql('postgres', 'CREATE DATABASE manfund_staging;');
  stgCluster.singleSql('postgres', 'CREATE DATABASE manfund_synthetic;');
  stgCluster.singleSql('postgres', 'CREATE DATABASE "MANFUND_SYNTHETIC";');
  advanceOrdinaryOids(stgCluster, 'manfund_staging');
  await stgCluster.startTcp(['host all all 127.0.0.1/32 trust']);

  const refAdmin = refCluster.makePool('manfund_synthetic', 'mf_bootstrap');
  const stgAdmin = stgCluster.makePool('manfund_staging', 'mf_bootstrap');
  const stgSynthAdmin = stgCluster.makePool('manfund_synthetic', 'mf_bootstrap');
  const stgUpperSynthAdmin = stgCluster.makePool('MANFUND_SYNTHETIC', 'mf_bootstrap');
  const stgProbe = stgCluster.makePool('manfund_staging', 'mf_probe');
  const stgAuth = stgCluster.makePool('manfund_staging', 'mf_auth');
  const stgProc = stgCluster.makePool('manfund_staging', 'mf_processor');
  t.after(() => Promise.allSettled([
    refAdmin.end(),
    stgAdmin.end(),
    stgSynthAdmin.end(),
    stgUpperSynthAdmin.end(),
    stgProbe.end(),
    stgAuth.end(),
    stgProc.end(),
  ]));

  // 1. Refuse bootstrapping manfund_synthetic AND uppercase "MANFUND_SYNTHETIC" (both JS & SQL guards!)
  const synthClient = await stgSynthAdmin.connect();
  try {
    await assert.rejects(
      () => bootstrapStagingDatabase({ client: synthClient, environment: 'staging' }),
      /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING/,
    );
  } finally {
    synthClient.release();
  }
  const upperSynthClient = await stgUpperSynthAdmin.connect();
  try {
    await assert.rejects(
      () => bootstrapStagingDatabase({ client: upperSynthClient, environment: 'staging' }),
      /SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING/,
    );
    await assert.rejects(
      () => upperSynthClient.query(readFileSync(DEFAULT_BASELINE_PATH, 'utf8')),
      /STAGING_BASELINE_REFUSED_ON_SYNTHETIC_DB/,
    );
    await assert.rejects(
      () => upperSynthClient.query(readFileSync(DEFAULT_GUARDS_PATH, 'utf8')),
      /STAGING_PATH_REFUSED_ON_SYNTHETIC_DB/,
    );
    await assert.rejects(
      () => upperSynthClient.query(readFileSync(DEFAULT_ROLES_PATH, 'utf8')),
      /STAGING_ROLES_REFUSED_ON_SYNTHETIC_DB/,
    );
  } finally {
    upperSynthClient.release();
  }

  // 2. Empty DB readiness MUST fail even though SELECT 1 succeeds!
  const emptyReady = await createSchemaCompatibleReadiness(stgAdmin)(new AbortController().signal);
  assert.equal(emptyReady, false, 'Empty PostgreSQL database passing SELECT 1 must NOT report ready');

  // 3. Bootstrap empty manfund_staging -> v66
  const adminClient = await stgAdmin.connect();
  let bootRes;
  try {
    bootRes = await bootstrapStagingDatabase({ client: adminClient, environment: 'staging' });
  } finally {
    adminClient.release();
  }
  assert.equal(bootRes.ok, true);
  assert.equal(bootRes.database, 'manfund_staging');
  assert.equal(bootRes.environment, 'staging');
  assert.equal(bootRes.version, 66);
  assert.equal(bootRes.sandboxRevoked, true);

  // Refuse re-bootstrapping non-empty manfund_staging
  const adminClient2 = await stgAdmin.connect();
  try {
    await assert.rejects(
      () => bootstrapStagingDatabase({ client: adminClient2, environment: 'staging' }),
      /STAGING_BASELINE_REQUIRES_EMPTY_DATABASE/,
    );
  } finally {
    adminClient2.release();
  }

  // Zero synthetic/fixture/user rows in manfund_staging
  const fixtureSchema = await stgAdmin.query(`SELECT 1 FROM pg_namespace WHERE nspname = 'mf_fixture'`);
  assert.equal(fixtureSchema.rowCount, 0, 'mf_fixture schema must NOT exist in manfund_staging');
  for (const tbl of ['mf_identity.account', 'mf_profile.person_profile', 'mf_opportunities.project', 'mf_community.feed_post']) {
    const cnt = (await stgAdmin.query(`SELECT count(*)::int AS n FROM ${tbl}`)).rows[0].n;
    assert.equal(cnt, 0, `Expected 0 rows in ${tbl} after clean staging bootstrap`);
  }
  assert.equal((await stgAdmin.query(`SELECT count(*)::int AS n FROM mf_profile.taxonomy_node`)).rows[0].n, 55);
  assert.equal((await stgAdmin.query(`SELECT count(*)::int AS n FROM mf_identity.age_assurance_region_config`)).rows[0].n, 4);
  assert.equal((await stgAdmin.query(`SELECT count(*)::int AS n FROM mf_governance.transparency_policy`)).rows[0].n, 4);
  assert.equal((await stgAdmin.query(`SELECT bool_and(NOT enabled) AS ok FROM mf_platform.federation_gate`)).rows[0].ok, true);
  assert.equal((await stgAdmin.query(`SELECT mf_meta.is_release_database() AS ok`)).rows[0].ok, true);

  // 4. Full catalog diff against intended v66 schema across all 11 dimensions
  const refClient = await refAdmin.connect();
  const stgDiffClient = await stgAdmin.connect();
  let diffRes;
  try {
    diffRes = await diffDatabaseCatalog(refClient, stgDiffClient, { sandboxRevoked: true });
  } finally {
    refClient.release();
    stgDiffClient.release();
  }
  assert.equal(
    diffRes.ok,
    true,
    `Catalog diff found ${diffRes.unexpectedCount} unexpected diff(s): ${JSON.stringify(diffRes.diff)} residual=${JSON.stringify(diffRes.residualSyntheticRoutines)}`,
  );
  assert.deepEqual(diffRes.residualSyntheticRoutines, []);
  console.log('J20 CATALOG DIFF COUNTS:', JSON.stringify(diffRes.counts));

  // Verify mf_sandbox and mf_identity.apply_local_reviewer are strictly denied to mf_auth
  await assert.rejects(
    () => stgAuth.query('SELECT * FROM mf_sandbox.adr012_escrow_hold LIMIT 1'),
    /permission denied/,
  );
  await assert.rejects(
    () => stgAuth.query("SELECT mf_identity.apply_local_reviewer(decode(repeat('00',32),'hex'))"),
    /permission denied/,
  );
  // Also verify apply_local_reviewer rejects non-synthetic even if called directly
  await assert.rejects(
    () => stgAdmin.query("SELECT mf_identity.apply_local_reviewer(decode(repeat('00',32),'hex'))"),
    /Denied/,
  );

  // Verify mf_meta.runtime_profile and mf_meta.staging_migration_history are strictly locked down
  for (const [roleName, rolePool] of [['mf_probe', stgProbe], ['mf_auth', stgAuth], ['mf_processor', stgProc]]) {
    for (const q of [
      'SELECT * FROM mf_meta.runtime_profile',
      "UPDATE mf_meta.runtime_profile SET environment = 'pilot' WHERE id = 1",
      'SELECT * FROM mf_meta.staging_migration_history',
      "DELETE FROM mf_meta.staging_migration_history",
    ]) {
      await assert.rejects(() => rolePool.query(q), /permission denied/, `${roleName} must be denied: ${q}`);
    }
  }

  // Verify staging DB enforces PUBLIC lockdown on mf_* objects
  const publicExec = await stgAdmin.query(`
    SELECT count(*)::int AS n
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname LIKE 'mf_%'
      AND (p.proacl IS NULL OR p.proacl::text ~ '(^|[{,])=')
  `);
  assert.equal(publicExec.rows[0].n, 0, 'Expected zero PUBLIC-executable mf_* functions on manfund_staging');

  // 5. Previous-client compatibility & readiness checks (schema bounds)
  const sig = new AbortController().signal;
  assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 66, expected: 66, max: 66 })(sig), true);
  assert.equal(await createSchemaCompatibleReadiness(stgAuth, { min: 66, expected: 66, max: 66 })(sig), true);
  assert.equal(await createSchemaCompatibleReadiness(stgProc, { min: 66, expected: 66, max: 66 })(sig), true);
  assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 65, expected: 65, max: 65 })(sig), false);
  assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 67, expected: 67, max: 67 })(sig), false);

  // 6. Functional smoke in MANFUND_MODE=staging (auth, profile, hiring, opportunities, realtime tickets, worker RPCs)
  const prevEnv = {
    MANFUND_MODE: process.env.MANFUND_MODE,
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
  };
  const bridgeSecret = randomBytes(32).toString('hex');
  try {
    // Local mode MUST fail closed against manfund_staging!
    process.env.MANFUND_MODE = 'local-synthetic';
    process.env.OIDC_BRIDGE_SECRET = bridgeSecret;
    process.env.OIDC_ISSUER = 'https://idp.staging.manfund.invalid/realms/manfund';
    process.env.OIDC_CLIENT_ID = 'manfund-web';
    const [localDeniedStatus, localDeniedBody] = await postgresAuth(stgAuth, {
      route: 'oidc/local-login',
      body: {
        issuer: process.env.OIDC_ISSUER,
        subject: 'sub-local-must-fail',
        audience: 'manfund-web',
        email: 'stage.user@manfund-staging.test',
        emailVerified: true,
      },
      bridgeSecretHeader: bridgeSecret,
    });
    assert.equal(localDeniedStatus, 503);
    assert.equal(localDeniedBody.error, 'AUTH_UNAVAILABLE');
    await assert.rejects(() => sweepExpiredPolls(stgProc), /UNSAFE_WORKER_POOL/);

    // Release/staging mode MUST succeed against manfund_staging!
    process.env.MANFUND_MODE = 'staging';
    const [loginStatus, loginBody] = await postgresAuth(stgAuth, {
      route: 'oidc/local-login',
      body: {
        issuer: process.env.OIDC_ISSUER,
        subject: 'sub-j20-stage-1',
        audience: 'manfund-web',
        email: 'crew.stage@manfund-staging.test',
        emailVerified: true,
      },
      bridgeSecretHeader: bridgeSecret,
    });
    assert.ok(loginStatus === 200 || loginStatus === 201, `Expected staging login 200/201, got ${loginStatus}: ${JSON.stringify(loginBody)}`);
    const sessionToken = loginBody?.session?.token;
    assert.ok(sessionToken, 'Expected session token from staging oidc/local-login');

    const [meStatus, meBody] = await postgresAuth(stgAuth, { route: 'me', token: sessionToken, body: {} });
    assert.equal(meStatus, 200, `Expected me 200, got ${meStatus}: ${JSON.stringify(meBody)}`);
    assert.equal(meBody.email, 'crew.stage@manfund-staging.test');

    // Profile, Opportunities, Hiring, Worker smoke on manfund_staging
    const [taxStatus, taxBody] = await postgresProfile(stgAuth, { route: 'taxonomy', method: 'GET', token: sessionToken, body: {} });
    assert.equal(taxStatus, 200, `Expected profile taxonomy read 200 on manfund_staging, got ${taxStatus}: ${JSON.stringify(taxBody)}`);
    const [oppStatus, oppBody] = await postgresOpportunities(stgAuth, { route: 'search', method: 'GET', token: sessionToken, body: {} });
    assert.equal(oppStatus, 200, `Expected opportunities search 200 on manfund_staging, got ${oppStatus}: ${JSON.stringify(oppBody)}`);
    const [appsStatus, appsBody] = await postgresHiring(stgAuth, { route: 'applications', method: 'GET', token: sessionToken, body: {} });
    assert.equal(appsStatus, 200, `Expected hiring applications read 200 on manfund_staging, got ${appsStatus}: ${JSON.stringify(appsBody)}`);

    // Realtime ticket issue (mf_auth) -> consume (mf_processor) on manfund_staging
    const tokenHash = createHash('sha256').update(sessionToken).digest();
    const rawTicket = randomBytes(24).toString('base64url');
    const ticketHash = createHash('sha256').update(rawTicket).digest();
    const issued = await stgAuth.query(
      `SELECT mf_identity.issue_realtime_ticket($1, $2, 'https://staging.manfund.invalid', 60) AS ok`,
      [tokenHash, ticketHash],
    );
    assert.equal(Boolean(issued.rows[0]?.ok), true);
    const consumed = await stgProc.query(
      `SELECT mf_identity.consume_realtime_ticket($1, 'https://staging.manfund.invalid') AS res`,
      [ticketHash],
    );
    assert.equal(consumed.rows[0]?.res?.accountId, meBody.accountId);

    // Worker sweepExpiredPolls on manfund_staging
    const sweepRes = await sweepExpiredPolls(stgProc);
    assert.deepEqual(sweepRes, { closedCount: 0 });

    // Exercise ALL remaining 8 worker modules live on manfund_staging (must fail closed in local mode, succeed in staging mode)
    const workerChecks = [
      ['postgres-worker', () => processNextUpload(stgProc), r => r?.reason === 'UNSAFE_WORKER_POOL', r => r?.status === 'IDLE'],
      ['media-worker', () => processNextRichMedia(stgProc), null, r => r !== undefined],
      ['podcast-ingest-worker', () => processNextPodcastIngest(stgProc), null, r => r !== undefined],
      ['compliance-worker', () => processNextComplianceJob(stgProc), null, r => r !== undefined],
      ['web-push-worker', () => processNextWebPushDelivery(stgProc), null, r => r !== undefined],
      ['webhook-worker', () => processNextWebhookDelivery(stgProc), null, r => r !== undefined],
      ['safelink-worker', () => syncSafeLinkCursor(stgProc), null, r => r !== undefined],
      ['rel-me-worker', () => processNextRelMeLink(stgProc), null, r => r !== undefined],
    ];
    process.env.MANFUND_MODE = 'local-synthetic';
    for (const [name, runWorker, localReturnCheck] of workerChecks) {
      if (localReturnCheck) {
        const res = await runWorker();
        assert.equal(localReturnCheck(res), true, `${name} must fail closed on manfund_staging in local mode, got ${JSON.stringify(res)}`);
      } else {
        await assert.rejects(runWorker, /UNSAFE_WORKER_POOL|FORBIDDEN|42501|Denied/i, `${name} must reject manfund_staging in local mode`);
      }
    }
    process.env.MANFUND_MODE = 'staging';
    for (const [name, runWorker, , stagingReturnCheck] of workerChecks) {
      const res = await runWorker();
      assert.equal(stagingReturnCheck(res), true, `${name} must run cleanly against manfund_staging in staging mode, got ${JSON.stringify(res)}`);
    }
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // 7. Backup & restore into a SECOND disposable PG19 cluster (different DB name + synthetic DB name check)
  const dumpFile = join(stgCluster.root, 'manfund_staging.dump');
  stgCluster.run('pg_dump', [
    '--host=127.0.0.1',
    `--port=${stgCluster.getPort()}`,
    '--username=mf_bootstrap',
    '--dbname=manfund_staging',
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    `--file=${dumpFile}`,
  ]);

  const restoreCluster = makeDisposableCluster(t, 'restore');
  restoreCluster.singleSql('postgres', 'CREATE DATABASE manfund_staging_restored;');
  restoreCluster.singleSql('postgres', 'CREATE DATABASE manfund_synthetic;');
  advanceOrdinaryOids(restoreCluster, 'manfund_staging_restored');
  await restoreCluster.startTcp(['host all all 127.0.0.1/32 trust']);

  const rstAdmin = restoreCluster.makePool('manfund_staging_restored', 'mf_bootstrap');
  const rstSynthAdmin = restoreCluster.makePool('manfund_synthetic', 'mf_bootstrap');
  const rstAuth = restoreCluster.makePool('manfund_staging_restored', 'mf_auth');
  const rstProc = restoreCluster.makePool('manfund_staging_restored', 'mf_processor');
  t.after(() => Promise.allSettled([rstAdmin.end(), rstSynthAdmin.end(), rstAuth.end(), rstProc.end()]));

  restoreCluster.run('pg_restore', [
    '--host=127.0.0.1',
    `--port=${restoreCluster.getPort()}`,
    '--username=mf_bootstrap',
    '--dbname=manfund_staging_restored',
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    dumpFile,
  ]);
  const rolesSql = readFileSync(DEFAULT_ROLES_PATH, 'utf8');
  await rstAdmin.query(rolesSql);
  await rstAdmin.query('SELECT mf_sandbox.revoke_release_access()');

  assert.equal((await rstAdmin.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v, 66);
  assert.equal((await rstAdmin.query('SELECT mf_meta.is_release_database() AS ok')).rows[0].ok, true);
  assert.equal((await rstAdmin.query('SELECT count(*)::int AS n FROM mf_identity.account')).rows[0].n, 1);
  assert.equal(await createSchemaCompatibleReadiness(rstAuth, { min: 66, expected: 66, max: 66 })(sig), true);

  // Full catalog diff between intended ref v66 and restored cluster
  const refClient2 = await refAdmin.connect();
  const rstDiffClient = await rstAdmin.connect();
  try {
    const rstDiff = await diffDatabaseCatalog(refClient2, rstDiffClient, { sandboxRevoked: true });
    assert.equal(rstDiff.ok, true, `Restored catalog diff failed: ${JSON.stringify(rstDiff.diff)}`);
  } finally {
    refClient2.release();
    rstDiffClient.release();
  }

  // Restoring staging dump into a DB named manfund_synthetic MUST fail is_release_database()!
  restoreCluster.run('pg_restore', [
    '--host=127.0.0.1',
    `--port=${restoreCluster.getPort()}`,
    '--username=mf_bootstrap',
    '--dbname=manfund_synthetic',
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    dumpFile,
  ]);
  assert.equal(
    (await rstSynthAdmin.query('SELECT mf_meta.is_release_database() AS ok')).rows[0].ok,
    false,
    'Restoring staging dump into manfund_synthetic must NEVER pass is_release_database()',
  );

  // Verify sandbox & local reviewer still denied on restored cluster
  await assert.rejects(() => rstAuth.query('SELECT * FROM mf_sandbox.adr012_escrow_hold LIMIT 1'), /permission denied/);
  await assert.rejects(() => rstAuth.query("SELECT mf_identity.apply_local_reviewer(decode(repeat('00',32),'hex'))"), /permission denied/);

  // 8. Supported upgrade, interrupted migration rollback, checksum & downgrade checks
  const upgClient = await stgAdmin.connect();
  try {
    // Clean v67 upgrade
    const v67Sql = `
      CREATE TABLE mf_meta.j20_upgrade_probe (id integer PRIMARY KEY, label text NOT NULL);
      INSERT INTO mf_meta.j20_upgrade_probe VALUES (1, 'v67-ok');
    `;
    const upg67 = await applyStagingUpgrade({
      client: upgClient,
      environment: 'staging',
      migrations: [{ version: 67, name: 'j20_upgrade_probe', sql: v67Sql }],
    });
    assert.equal(upg67.ok, true);
    assert.equal(upg67.startVersion, 66);
    assert.equal(upg67.endVersion, 67);
    assert.equal(upg67.applied.length, 1);

    // Previous-client compatibility: v66 client rejects v67 DB, and v68 client rejects v67 DB!
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 66, expected: 66, max: 66 })(sig), false);
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 67, expected: 67, max: 67 })(sig), true);
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, SCHEMA_COMPATIBILITY)(sig), false);

    // Downgrade refused (DB is at 67, caller only supplies up to 66)
    await assert.rejects(
      () => applyStagingUpgrade({
        client: upgClient,
        environment: 'staging',
        migrations: [{ version: 66, name: 'baseline', sql: 'SELECT 1;' }],
      }),
      /DOWNGRADE_REFUSED/,
    );

    // Checksum mismatch refused on already-applied v67
    await assert.rejects(
      () => applyStagingUpgrade({
        client: upgClient,
        environment: 'staging',
        allowAhead: true,
        migrations: [{ version: 67, name: 'j20_upgrade_probe', sql: 'SELECT 2;' }],
      }),
      /MIGRATION_CHECKSUM_MISMATCH:v67/,
    );

    // Interrupted/failed migration v68 rolls back completely (zero partial DDL)
    const brokenV68 = `
      CREATE TABLE mf_meta.j20_broken_v68 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_broken_v68 VALUES (1);
      DO $fail$ BEGIN RAISE EXCEPTION 'SIMULATED_INTERRUPTED_MIGRATION'; END $fail$;
    `;
    await assert.rejects(
      () => applyStagingUpgrade({
        client: upgClient,
        environment: 'staging',
        migrations: [
          { version: 67, name: 'j20_upgrade_probe', sql: v67Sql, sha256: sha256Hex(v67Sql) },
          { version: 68, name: 'j20_broken_v68', sql: brokenV68 },
        ],
      }),
      /SIMULATED_INTERRUPTED_MIGRATION/,
    );
    assert.equal((await upgClient.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v, 67);
    assert.equal((await upgClient.query(`SELECT to_regclass('mf_meta.j20_broken_v68') AS r`)).rows[0].r, null);
    assert.equal((await upgClient.query(`SELECT count(*)::int AS n FROM mf_meta.staging_migration_history WHERE version = 68`)).rows[0].n, 0);

    // Recovery: fixed v68 replays cleanly and commits!
    const fixedV68 = `
      CREATE TABLE mf_meta.j20_fixed_v68 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v68 VALUES (1);
    `;
    const rec68 = await applyStagingUpgrade({
      client: upgClient,
      environment: 'staging',
      migrations: [
        { version: 67, name: 'j20_upgrade_probe', sql: v67Sql, sha256: sha256Hex(v67Sql) },
        { version: 68, name: 'j20_fixed_v68', sql: fixedV68 },
      ],
    });
    assert.equal(rec68.ok, true);
    assert.equal(rec68.startVersion, 67);
    assert.equal(rec68.endVersion, 68);
    assert.equal((await upgClient.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v, 68);
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, { min: 68, expected: 68, max: 68 })(sig), true);
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, SCHEMA_COMPATIBILITY)(sig), false);
    assert.equal((await upgClient.query('SELECT count(*)::int AS n FROM mf_meta.j20_fixed_v68')).rows[0].n, 1);

    // Verify duplicate migration versions are refused BEFORE starting any DDL (Bug E)
    await assert.rejects(
      () => applyStagingUpgrade({
        client: upgClient,
        environment: 'staging',
        migrations: [
          { version: 69, name: 'dup_a', sql: 'CREATE TABLE mf_meta.j20_dup_a (id integer PRIMARY KEY);' },
          { version: 69, name: 'dup_b', sql: 'CREATE TABLE mf_meta.j20_dup_b (id integer PRIMARY KEY);' },
        ],
      }),
      /DUPLICATE_MIGRATION_VERSION:69/,
    );
    assert.equal((await upgClient.query(`SELECT to_regclass('mf_meta.j20_dup_a') AS r`)).rows[0].r, null);

    // Upgrade probe v73 matches current SCHEMA_COMPATIBILITY (73)
    const fixedV69 = `
      CREATE TABLE mf_meta.j20_fixed_v69 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v69 VALUES (1);
    `;
    const fixedV70 = `
      CREATE TABLE mf_meta.j20_fixed_v70 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v70 VALUES (1);
    `;
    const fixedV71 = `
      CREATE TABLE mf_meta.j20_fixed_v71 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v71 VALUES (1);
    `;
    const fixedV72 = `
      CREATE TABLE mf_meta.j20_fixed_v72 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v72 VALUES (1);
    `;
    const fixedV73 = `
      CREATE TABLE mf_meta.j20_fixed_v73 (id integer PRIMARY KEY);
      INSERT INTO mf_meta.j20_fixed_v73 VALUES (1);
    `;
    const rec73 = await applyStagingUpgrade({
      client: upgClient,
      environment: 'staging',
      migrations: [
        { version: 67, name: 'j20_upgrade_probe', sql: v67Sql, sha256: sha256Hex(v67Sql) },
        { version: 68, name: 'j20_fixed_v68', sql: fixedV68, sha256: sha256Hex(fixedV68) },
        { version: 69, name: 'j20_fixed_v69', sql: fixedV69 },
        { version: 70, name: 'j20_fixed_v70', sql: fixedV70 },
        { version: 71, name: 'j20_fixed_v71', sql: fixedV71 },
        { version: 72, name: 'j20_fixed_v72', sql: fixedV72 },
        { version: 73, name: 'j20_fixed_v73', sql: fixedV73 },
      ],
    });
    assert.equal(rec73.ok, true);
    assert.equal(rec73.endVersion, 73);
    assert.equal(await createSchemaCompatibleReadiness(stgProbe, SCHEMA_COMPATIBILITY)(sig), true);

    // Verify re-applying guards + roles (EVEN with default revokeSandbox: false) stays idempotent AND NEVER resurrects mf_sandbox or apply_local_reviewer (Bug A)
    const guardReapply = await applyStagingUpgrade({
      client: upgClient,
      environment: 'staging',
      reapplyGuards: true,
      reapplyRoles: true,
      guardsPath: DEFAULT_GUARDS_PATH,
      rolesPath: DEFAULT_ROLES_PATH,
    });
    assert.equal(guardReapply.ok, true);
    await assert.rejects(
      () => stgAuth.query('SELECT * FROM mf_sandbox.adr012_escrow_hold LIMIT 1'),
      /permission denied/,
    );
    await assert.rejects(
      () => stgAuth.query("SELECT mf_identity.apply_local_reviewer(decode(repeat('00',32),'hex'))"),
      /permission denied/,
    );

    // Also verify standalone roles-and-grants.sql does NOT grant mf_sandbox or apply_local_reviewer
    await upgClient.query(readFileSync(DEFAULT_ROLES_PATH, 'utf8'));
    await assert.rejects(
      () => stgAuth.query('SELECT * FROM mf_sandbox.adr012_escrow_hold LIMIT 1'),
      /permission denied/,
    );
    await assert.rejects(
      () => stgAuth.query("SELECT mf_identity.apply_local_reviewer(decode(repeat('00',32),'hex'))"),
      /permission denied/,
    );

    // Verify concurrent advisory lock contention blocks second upgrade until lock is released
    const lockHolder = await stgAdmin.connect();
    let upgradeSettled = false;
    try {
      await lockHolder.query('SELECT pg_catalog.pg_advisory_lock($1)', [STAGING_ADVISORY_LOCK_KEY]);
      const tryRes = await upgClient.query('SELECT pg_catalog.pg_try_advisory_lock($1) AS acquired', [STAGING_ADVISORY_LOCK_KEY]);
      assert.equal(tryRes.rows[0].acquired, false, 'Second session must not acquire held staging advisory lock');
      const blockedPromise = applyStagingUpgrade({
        client: upgClient,
        environment: 'staging',
        migrations: [],
      }).then((r) => {
        upgradeSettled = true;
        return r;
      });
      await new Promise(resolveDelay => setTimeout(resolveDelay, 150));
      assert.equal(upgradeSettled, false, 'applyStagingUpgrade must wait while advisory lock is held');
      await lockHolder.query('SELECT pg_catalog.pg_advisory_unlock($1)', [STAGING_ADVISORY_LOCK_KEY]);
      const unblocked = await blockedPromise;
      assert.equal(unblocked.ok, true);
    } finally {
      await lockHolder.query('SELECT pg_catalog.pg_advisory_unlock_all()').catch(() => {});
      lockHolder.release();
    }
  } finally {
    upgClient.release();
  }
});
