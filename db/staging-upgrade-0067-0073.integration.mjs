import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { bootstrapStagingDatabase } from './staging/bootstrap.mjs';
import { createSchemaCompatibleReadiness, SCHEMA_COMPATIBILITY } from '../packages/platform/runtime-config.mjs';

const PG_BIN = process.env.PG_BIN || '';
const PYTHON = process.env.STUDIO_PYTHON || 'python';
const UPGRADE_SQL_PATH = join(process.cwd(), 'db/staging/upgrade-0067-0073.sql');

function sha8(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 8).toUpperCase();
}

function makeDisposableCluster(t, label) {
  const root = mkdtempSync(join(tmpdir(), `mf-stg-up-${label}-`));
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

  let port = null;
  async function startTcp(hbaLines) {
    writeFileSync(join(data, 'pg_hba.conf'), hbaLines.join('\n') + '\n');
    const srv = createServer().listen(0, '127.0.0.1');
    await once(srv, 'listening');
    port = srv.address().port;
    await new Promise((resolve) => srv.close(resolve));
    run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
    return port;
  }

  t.after(() => {
    if (existsSync(join(data, 'postmaster.pid'))) {
      run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  return {
    startTcp,
    makePool: (database, user) => new Pool({ host: '127.0.0.1', port, database, user, ssl: false, max: 4 }),
  };
}

test('Batch D staging upgrade: preserves frozen v66/migration hashes and upgrades manfund_staging v66 -> v73 on PG19', async (t) => {
  // 1. Verify preserved migration SHA-256 prefixes
  assert.equal(sha8('db/migrations/0066_reassessment_fixes.sql'), '2D814078');
  assert.equal(sha8('db/migrations/0070_j15_eight_step_state_machine.sql'), 'D90A23E0');
  assert.equal(sha8('db/migrations/0071_j28_vault_recheck_policy.sql'), 'C232F7B5');
  assert.equal(sha8('db/migrations/0072_j22_j24_worker_health_and_outbox_fencing.sql'), '33D8899C');
  assert.equal(sha8('db/migrations/0073_j30_governance_credits_hardening.sql'), '92013803');
  assert.equal(existsSync('db/staging/baseline-v66.sql'), true);

  if (!PG_BIN) {
    t.skip('PG_BIN not configured');
    return;
  }

  const cluster = makeDisposableCluster(t, 'v66-v73');
  await cluster.startTcp([
    'host postgres mf_bootstrap 127.0.0.1/32 trust',
    'host manfund_staging mf_bootstrap 127.0.0.1/32 trust',
    'host manfund_staging mf_auth 127.0.0.1/32 trust',
    'host manfund_staging mf_probe 127.0.0.1/32 trust',
    'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust',
    'host all all 0.0.0.0/0 reject',
    'host all all ::/0 reject',
  ]);

  const adminPg = cluster.makePool('postgres', 'mf_bootstrap');
  t.after(() => adminPg.end());
  await adminPg.query('CREATE DATABASE manfund_staging');
  await adminPg.query('CREATE DATABASE manfund_synthetic');

  const stagingAdmin = cluster.makePool('manfund_staging', 'mf_bootstrap');
  const synthAdmin = cluster.makePool('manfund_synthetic', 'mf_bootstrap');
  const stagingProbe = cluster.makePool('manfund_staging', 'mf_probe');
  const stagingAuth = cluster.makePool('manfund_staging', 'mf_auth');
  t.after(async () => {
    await stagingAuth.end();
    await stagingProbe.end();
    await synthAdmin.end();
    await stagingAdmin.end();
  });

  // 2. Bootstrap clean non-synthetic staging DB at v66
  const client = await stagingAdmin.connect();
  try {
    await bootstrapStagingDatabase({
      client,
      environment: 'staging',
      revokeSandbox: true,
    });
  } finally {
    client.release();
  }

  const vBefore = Number((await stagingAdmin.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v);
  assert.equal(vBefore, 66);

  // Readiness MUST fail at v66 because runtime expects v73
  const sig = new AbortController().signal;
  const readiness = createSchemaCompatibleReadiness(stagingProbe, SCHEMA_COMPATIBILITY);
  assert.equal(await readiness(sig), false);

  // 3. Upgrade SQL MUST refuse execution on manfund_synthetic
  const upgradeSql = readFileSync(UPGRADE_SQL_PATH, 'utf8');
  await assert.rejects(
    async () => {
      await synthAdmin.query(upgradeSql);
    },
    /STAGING_UPGRADE_REFUSED_ON_SYNTHETIC_DB/,
  );

  // 4a. Simulated mid-file failure inside transaction MUST roll back atomically to v66
  const rbClient = await stagingAdmin.connect();
  try {
    await rbClient.query('BEGIN');
    await rbClient.query(upgradeSql);
    await assert.rejects(
      async () => {
        await rbClient.query(`DO $$ BEGIN RAISE EXCEPTION 'SIMULATED_MID_UPGRADE_FAILURE'; END $$;`);
      },
      /SIMULATED_MID_UPGRADE_FAILURE/,
    );
    await rbClient.query('ROLLBACK');
  } finally {
    rbClient.release();
  }
  const vAfterRollback = Number((await stagingAdmin.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v);
  assert.equal(vAfterRollback, 66, 'Aborted upgrade transaction must roll back cleanly to v66');
  const colAfterRollback = await stagingAdmin.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'mf_opportunities' AND table_name = 'project' AND column_name = 'evidence_note'`,
  );
  assert.equal(colAfterRollback.rowCount, 0, 'Rolled-back upgrade must leave no partial DDL (evidence_note)');

  // 4b. Apply upgrade-0067-0073.sql atomically on manfund_staging
  const upClient = await stagingAdmin.connect();
  try {
    await upClient.query('BEGIN');
    await upClient.query(upgradeSql);
    await upClient.query('COMMIT');
  } catch (err) {
    await upClient.query('ROLLBACK');
    throw err;
  } finally {
    upClient.release();
  }

  // 5. Verify v73 schema, readiness = true, sandbox revoked, and zero leftover <> 'manfund_synthetic' checks in new routines
  const vAfter = Number((await stagingAdmin.query('SELECT mf_meta.current_schema_version() AS v')).rows[0].v);
  assert.equal(vAfter, 73);
  assert.equal(await readiness(sig), true);

  const sandboxCheck = await stagingAuth.query(
    `SELECT has_schema_privilege('mf_auth', 'mf_sandbox', 'USAGE') AS has_usage`,
  );
  assert.equal(sandboxCheck.rows[0].has_usage, false);

  const badRoutines = await stagingAdmin.query(
    `SELECT n.nspname, p.proname
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('mf_hiring', 'mf_engagements', 'mf_opportunities', 'mf_governance', 'mf_credits', 'mf_meta')
       AND p.prosrc ILIKE '%<> ''manfund_synthetic''%'`,
  );
  assert.deepEqual(badRoutines.rows, [], `Routines still gated strictly on manfund_synthetic: ${JSON.stringify(badRoutines.rows)}`);

  const markerCheck = await stagingAdmin.query('SELECT mf_meta.is_release_database() AS is_rel');
  assert.equal(markerCheck.rows[0].is_rel, true);

  // 6. Verify mf_auth EXECUTE grants on upgraded SECURITY DEFINER routines and fail-closed execution
  const execChecks = await stagingAdmin.query(
    `SELECT
       has_function_privilege('mf_auth', 'mf_opportunities.submit_project_verification(bytea, uuid, integer, text, text)', 'EXECUTE') AS opp_exec,
       has_function_privilege('mf_auth', 'mf_governance.decide_content_flag(bytea, uuid, text, text)', 'EXECUTE') AS gov_exec,
       has_function_privilege('mf_auth', 'mf_orgs.corroborate_credit(bytea, uuid, text)', 'EXECUTE') AS credit_exec`,
  );
  assert.equal(execChecks.rows[0].opp_exec, true);
  assert.equal(execChecks.rows[0].gov_exec, true);
  assert.equal(execChecks.rows[0].credit_exec, true);

  // Calling with an unauthenticated bearer must fail closed via session lookup ('Denied', 42501)
  await assert.rejects(
    async () => {
      await stagingAuth.query(
        `SELECT mf_opportunities.submit_project_verification(decode('00000000', 'hex'), '00000000-0000-4000-8000-000000000001'::uuid, 1, 'SUBMIT', 'note')`,
      );
    },
    (err) => err && err.code === '42501' && /Denied/.test(err.message),
  );
});
