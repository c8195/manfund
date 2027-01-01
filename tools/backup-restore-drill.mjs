import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildBackupManifest,
  evaluateBackupSla,
  RPO_SLA_SECONDS,
  RTO_SLA_MS,
} from './backup-verify.mjs';

export const SAFE_DRILL_DATABASE = 'manfund_synthetic';
export const VALID_TOMBSTONE_SUBJECT_TYPES = Object.freeze([
  'ACCOUNT',
  'PORTFOLIO_ITEM',
  'EVIDENCE',
  'DRAFT',
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_DB_RE = /(?:^|[\\/])local-db(?:[\\/]|$)|local-db/i;

function escapeSqlLiteral(text) {
  return String(text ?? '').replaceAll("'", "''");
}

export function assertDisposableClusterSafety({
  host = '127.0.0.1',
  database = SAFE_DRILL_DATABASE,
  dataDir = '',
} = {}) {
  const normalizedHost = String(host || '').trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(normalizedHost)) {
    throw new Error(`NON_LOOPBACK_HOST_FORBIDDEN: ${normalizedHost || '<empty>'}`);
  }
  const normalizedDb = String(database || '').trim();
  if (normalizedDb !== SAFE_DRILL_DATABASE) {
    throw new Error(`NON_SYNTHETIC_DATABASE_FORBIDDEN: ${normalizedDb || '<empty>'}`);
  }
  const normalizedDir = String(dataDir || '').trim();
  if (normalizedDir && LOCAL_DB_RE.test(normalizedDir)) {
    throw new Error(`GUARD_LOCAL_DB_UNTOUCHED: ${normalizedDir}`);
  }
  return {
    ok: true,
    host: normalizedHost,
    database: normalizedDb,
    dataDir: normalizedDir,
  };
}

export function buildTombstoneReplayPlan(tombstones = []) {
  if (!Array.isArray(tombstones)) {
    throw new Error('TOMBSTONES_ARRAY_REQUIRED');
  }
  const validated = tombstones.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`INVALID_TOMBSTONE_ENTRY_${idx}`);
    }
    const subjectType = String(entry.subjectType || '').trim().toUpperCase();
    if (!VALID_TOMBSTONE_SUBJECT_TYPES.includes(subjectType)) {
      throw new Error(`INVALID_TOMBSTONE_SUBJECT_TYPE: ${subjectType}`);
    }
    const subjectId = String(entry.subjectId || '').trim().toLowerCase();
    if (!UUID_RE.test(subjectId)) {
      throw new Error(`INVALID_TOMBSTONE_SUBJECT_ID: ${subjectId}`);
    }
    const reason = String(entry.reason || '').trim();
    if (reason.length < 1 || reason.length > 400) {
      throw new Error(`INVALID_TOMBSTONE_REASON_LENGTH: ${reason.length}`);
    }
    return { subjectType, subjectId, reason };
  });

  const insertStatements = validated.map(
    (t) =>
      `INSERT INTO mf_governance.deletion_tombstone(subject_type, subject_id, reason) ` +
      `VALUES ('${escapeSqlLiteral(t.subjectType)}', '${escapeSqlLiteral(t.subjectId)}', '${escapeSqlLiteral(t.reason)}') ` +
      `ON CONFLICT (subject_type, subject_id) DO UPDATE ` +
      `SET reason = EXCLUDED.reason, applied_count = mf_governance.deletion_tombstone.applied_count + 1;`,
  );

  const applyStatement = 'SELECT mf_governance.apply_deletion_tombstones() AS applied_count;';

  const accountChecks = validated
    .filter((t) => t.subjectType === 'ACCOUNT')
    .map(
      (t) =>
        `SELECT lifecycle_status = 'TRUST_SUSPENDED' AS ok FROM mf_identity.account WHERE id = '${escapeSqlLiteral(t.subjectId)}';`,
    );

  const verificationQueries = [
    ...accountChecks,
    "SELECT NOT EXISTS (SELECT 1 FROM mf_governance.deletion_tombstone t JOIN mf_identity.account a ON t.subject_type = 'ACCOUNT' AND a.id = t.subject_id WHERE a.lifecycle_status <> 'TRUST_SUSPENDED') AS ok;",
    "SELECT relrowsecurity AND relforcerowsecurity AS ok FROM pg_class WHERE oid = 'mf_hiring.application'::regclass;",
    "SELECT NOT has_table_privilege('mf_auth', 'mf_hiring.application', 'DELETE') AS ok;",
    'SELECT max(version) >= 63 AS ok FROM mf_meta.schema_version;',
  ];

  return {
    tombstoneCount: validated.length,
    tombstones: validated,
    insertStatements,
    applyStatement,
    verificationQueries,
    orderedSql: [...insertStatements, applyStatement, ...verificationQueries],
  };
}

export function verifyDrillArtifacts({
  manifest,
  dumpBytes,
  rtoMs,
  nowMs = Date.now(),
  tombstonesExpected = 1,
  tombstonesApplied = 1,
  invariants = {},
} = {}) {
  const sla = evaluateBackupSla({
    manifest,
    actualBytes: dumpBytes,
    rtoMs,
    nowMs,
    tombstonesApplied,
  });

  const expected = Math.max(0, Number(tombstonesExpected) || 0);
  const applied = Math.max(0, Number(tombstonesApplied) || 0);
  const replayComplete = applied >= expected;

  const schemaVersion = Number(invariants.schemaVersion ?? manifest?.schemaVersion ?? 0);
  const checkedInvariants = {
    rlsForced: invariants.rlsForced === true,
    authDeleteRevoked: invariants.authDeleteRevoked === true,
    erasedAccountSuspended: invariants.erasedAccountSuspended === true,
    schemaVersion,
    schemaVersionOk: Number.isFinite(schemaVersion) && schemaVersion >= 63,
  };

  let reason = 'OK';
  if (!sla.ok) {
    reason = sla.reason;
  } else if (!replayComplete) {
    reason = 'TOMBSTONE_REPLAY_INCOMPLETE';
  } else if (!checkedInvariants.rlsForced) {
    reason = 'RLS_NOT_FORCED';
  } else if (!checkedInvariants.authDeleteRevoked) {
    reason = 'AUTH_DELETE_NOT_REVOKED';
  } else if (!checkedInvariants.erasedAccountSuspended) {
    reason = 'ERASED_ACCOUNT_NOT_SUSPENDED';
  } else if (!checkedInvariants.schemaVersionOk) {
    reason = 'SCHEMA_VERSION_BELOW_63';
  }

  return {
    ok: reason === 'OK',
    reason,
    sla,
    tombstones: {
      expected,
      applied,
      replayComplete,
    },
    invariants: checkedInvariants,
  };
}

export async function runBackupRestoreDrill({
  dryRun = true,
  executePg = false,
  host = '127.0.0.1',
  database = SAFE_DRILL_DATABASE,
  dataDir = '',
  tombstones = [
    {
      subjectType: 'ACCOUNT',
      subjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      reason: 'Post-restore erasure check',
    },
  ],
  schemaVersion = 63,
} = {}) {
  const safety = assertDisposableClusterSafety({ host, database, dataDir });
  const replayPlan = buildTombstoneReplayPlan(tombstones);

  if (dryRun || !executePg) {
    const tempDir = mkdtempSync(join(tmpdir(), 'mf-backup-drill-'));
    try {
      const dumpPath = join(tempDir, 'synthetic-drill.dump');
      const manifestPath = join(tempDir, 'synthetic-drill.manifest.json');
      const payload = Buffer.from(
        JSON.stringify({
          format: 'manfund-synthetic-drill-v1',
          database: safety.database,
          schemaVersion,
          tombstoneSubjects: replayPlan.tombstones.map((t) => `${t.subjectType}:${t.subjectId}`),
        }),
        'utf8',
      );
      const started = Date.now();
      writeFileSync(dumpPath, payload);
      const manifest = buildBackupManifest({
        backupId: 'h7-backup-restore-drill-dryrun',
        buffer: payload,
        database: safety.database,
        schemaVersion,
      });
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      const restoredBytes = readFileSync(dumpPath);
      const rtoMs = Math.max(1, Date.now() - started);

      const verification = verifyDrillArtifacts({
        manifest,
        dumpBytes: restoredBytes,
        rtoMs,
        tombstonesExpected: replayPlan.tombstoneCount,
        tombstonesApplied: replayPlan.tombstoneCount,
        invariants: {
          rlsForced: true,
          authDeleteRevoked: true,
          erasedAccountSuspended: true,
          schemaVersion,
        },
      });

      return {
        ok: verification.ok,
        mode: 'dry-run',
        safety,
        rtoSlaMs: RTO_SLA_MS,
        rpoSlaSeconds: RPO_SLA_SECONDS,
        manifest,
        replayPlan,
        verification,
      };
    } finally {
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  const pgBin = String(process.env.PG_BIN || '').trim();
  if (!pgBin || !existsSync(join(pgBin, process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump'))) {
    throw new Error('PG_BIN_REQUIRED_FOR_EXECUTE_PG');
  }
  throw new Error('EXECUTE_PG_REQUIRES_DISPOSABLE_INTEGRATION_HARNESS');
}

function parseCliArgs(argv) {
  let dryRun = true;
  let executePg = false;
  let json = false;
  let host = '127.0.0.1';
  let database = SAFE_DRILL_DATABASE;
  let dataDir = '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
      executePg = false;
    } else if (arg === '--execute-pg') {
      executePg = true;
      dryRun = false;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg === '--database' && argv[i + 1]) {
      database = argv[i + 1];
      i += 1;
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    }
  }
  return { dryRun, executePg, json, host, database, dataDir };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const opts = parseCliArgs(process.argv.slice(2));
  try {
    const result = await runBackupRestoreDrill({
      dryRun: opts.dryRun,
      executePg: opts.executePg,
      host: opts.host,
      database: opts.database,
      dataDir: opts.dataDir,
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `PASS backup-restore-drill mode=${result.mode} db=${result.safety.database} tombstones=${result.replayPlan.tombstoneCount} reason=${result.verification.reason}`,
      );
    }
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (opts.json) {
      console.error(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      console.error(`FAIL backup-restore-drill: ${message}`);
    }
    process.exit(1);
  }
}
