import { pathToFileURL } from 'node:url';
import { createObjectStorageAdapter } from '../packages/uploads/object-storage.mjs';

export const CERT_IN_AUDIT_FLOOR_DAYS = 180;
export const DEFAULT_RETENTION_DAYS = 90;
export const DEFAULT_QUARANTINE_RETENTION_DAYS = 7;
export const DEFAULT_MONTHS_AHEAD = 2;
export const DEFAULT_GC_LIMIT = 100;

export const PARTITIONED_LOG_TABLES = Object.freeze([
  'mf_platform.audit_event_archive',
  'mf_governance.rate_limit_hit_log',
  'mf_hiring.notification_archive',
  'mf_platform.realtime_event_log',
]);

export const CERT_IN_180D_TABLES = new Set([
  'mf_platform.audit_event_archive',
  'mf_platform.realtime_event_log',
]);

export const MATERIALIZED_VIEWS = Object.freeze([
  'mf_community.mv_trending_hashtags',
  'mf_profile.mv_creator_stats',
  'mf_governance.mv_retention_cohort_summary',
]);

function isNonLocalRuntimeMode(env = {}) {
  const mode = String(env?.MANFUND_MODE ?? '').trim().toLowerCase();
  const mfEnv = String(env?.MANFUND_ENV ?? '').trim().toLowerCase();
  return mode === 'staging' || mode === 'live' || mfEnv === 'staging' || mfEnv === 'live';
}

function parseIntFlag(raw, flagName) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw new Error(`MISSING_FLAG_VALUE:${flagName}`);
  }
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    throw new Error(`INVALID_INTEGER_FLAG:${flagName}`);
  }
  return n;
}

export function parseArchiveRetentionArgs(argv = []) {
  const args = {
    apply: false,
    dryRun: true,
    explicitMode: null,
    retentionDays: DEFAULT_RETENTION_DAYS,
    auditRetentionDays: CERT_IN_AUDIT_FLOOR_DAYS,
    quarantineRetentionDays: DEFAULT_QUARANTINE_RETENTION_DAYS,
    monthsAhead: DEFAULT_MONTHS_AHEAD,
    gcLimit: DEFAULT_GC_LIMIT,
    ensurePartitions: false,
    archiveRows: false,
    dropPartitions: false,
    mediaGc: false,
    refreshMviews: false,
    all: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--dry-run') {
      if (args.explicitMode === 'apply') throw new Error('CONFLICTING_MODE_FLAGS');
      args.explicitMode = 'dry-run';
      args.dryRun = true;
      args.apply = false;
    } else if (arg === '--apply') {
      if (args.explicitMode === 'dry-run') throw new Error('CONFLICTING_MODE_FLAGS');
      args.explicitMode = 'apply';
      args.apply = true;
      args.dryRun = false;
    } else if (arg === '--retention-days') {
      args.retentionDays = parseIntFlag(argv[++i], '--retention-days');
    } else if (arg.startsWith('--retention-days=')) {
      args.retentionDays = parseIntFlag(arg.slice('--retention-days='.length), '--retention-days');
    } else if (arg === '--audit-retention-days') {
      args.auditRetentionDays = parseIntFlag(argv[++i], '--audit-retention-days');
    } else if (arg.startsWith('--audit-retention-days=')) {
      args.auditRetentionDays = parseIntFlag(arg.slice('--audit-retention-days='.length), '--audit-retention-days');
    } else if (arg === '--quarantine-retention-days') {
      args.quarantineRetentionDays = parseIntFlag(argv[++i], '--quarantine-retention-days');
    } else if (arg.startsWith('--quarantine-retention-days=')) {
      args.quarantineRetentionDays = parseIntFlag(arg.slice('--quarantine-retention-days='.length), '--quarantine-retention-days');
    } else if (arg === '--months-ahead') {
      args.monthsAhead = parseIntFlag(argv[++i], '--months-ahead');
    } else if (arg.startsWith('--months-ahead=')) {
      args.monthsAhead = parseIntFlag(arg.slice('--months-ahead='.length), '--months-ahead');
    } else if (arg === '--gc-limit') {
      args.gcLimit = parseIntFlag(argv[++i], '--gc-limit');
    } else if (arg.startsWith('--gc-limit=')) {
      args.gcLimit = parseIntFlag(arg.slice('--gc-limit='.length), '--gc-limit');
    } else if (arg === '--ensure-partitions') {
      args.ensurePartitions = true;
    } else if (arg === '--archive-rows') {
      args.archiveRows = true;
    } else if (arg === '--drop-partitions') {
      args.dropPartitions = true;
    } else if (arg === '--media-gc') {
      args.mediaGc = true;
    } else if (arg === '--refresh-mviews') {
      args.refreshMviews = true;
    } else if (arg === '--all') {
      args.all = true;
    } else if (arg === '--json') {
      args.json = true;
    } else {
      throw new Error(`UNKNOWN_ARGUMENT:${arg}`);
    }
  }

  const anySpecificTask =
    args.ensurePartitions ||
    args.archiveRows ||
    args.dropPartitions ||
    args.mediaGc ||
    args.refreshMviews;

  if (args.all || !anySpecificTask) {
    args.ensurePartitions = true;
    args.archiveRows = true;
    args.dropPartitions = true;
    args.mediaGc = true;
    args.refreshMviews = true;
  }

  return args;
}

export function validateRetentionConfig(config = {}) {
  const auditDays = config.auditRetentionDays ?? CERT_IN_AUDIT_FLOOR_DAYS;
  if (!Number.isInteger(auditDays) || auditDays < CERT_IN_AUDIT_FLOOR_DAYS) {
    const err = new Error(
      `CERT_IN_180D_FLOOR_VIOLATION: auditRetentionDays (${String(auditDays)}) must be >= ${CERT_IN_AUDIT_FLOOR_DAYS}`,
    );
    err.code = 'CERT_IN_180D_FLOOR_VIOLATION';
    throw err;
  }

  const retentionDays = config.retentionDays ?? DEFAULT_RETENTION_DAYS;
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    const err = new Error(`INVALID_RETENTION_DAYS: ${String(retentionDays)}`);
    err.code = 'INVALID_RETENTION_DAYS';
    throw err;
  }

  const quarantineDays = config.quarantineRetentionDays ?? DEFAULT_QUARANTINE_RETENTION_DAYS;
  if (!Number.isInteger(quarantineDays) || quarantineDays < 1 || quarantineDays > 3650) {
    const err = new Error(`INVALID_QUARANTINE_RETENTION_DAYS: ${String(quarantineDays)}`);
    err.code = 'INVALID_QUARANTINE_RETENTION_DAYS';
    throw err;
  }

  const monthsAhead = config.monthsAhead ?? DEFAULT_MONTHS_AHEAD;
  if (!Number.isInteger(monthsAhead) || monthsAhead < 0 || monthsAhead > 24) {
    const err = new Error(`INVALID_MONTHS_AHEAD: ${String(monthsAhead)}`);
    err.code = 'INVALID_MONTHS_AHEAD';
    throw err;
  }

  const gcLimit = config.gcLimit ?? DEFAULT_GC_LIMIT;
  if (!Number.isInteger(gcLimit) || gcLimit < 1 || gcLimit > 500) {
    const err = new Error(`INVALID_GC_LIMIT: ${String(gcLimit)}`);
    err.code = 'INVALID_GC_LIMIT';
    throw err;
  }

  return {
    ...config,
    auditRetentionDays: auditDays,
    retentionDays,
    quarantineRetentionDays: quarantineDays,
    monthsAhead,
    gcLimit,
  };
}

export function resolveRetentionPgConfig(env = process.env) {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const nonLocal = isNonLocalRuntimeMode(sourceEnv);
  const sslMode = String(sourceEnv.PGSSLMODE ?? '').trim().toLowerCase();
  const useSsl = nonLocal || (sslMode !== '' && sslMode !== 'disable');
  const ssl = useSsl ? { rejectUnauthorized: true } : false;

  const connStr = sourceEnv.WORKER_DATABASE_URL ?? sourceEnv.DATABASE_URL;
  if (connStr && String(connStr).trim() !== '') {
    return {
      connectionString: String(connStr).trim(),
      ssl,
      max: 2,
    };
  }

  const port = Number(sourceEnv.PGPORT ?? 5432);
  return {
    host: sourceEnv.PGHOST ?? '127.0.0.1',
    port: Number.isInteger(port) && port > 0 ? port : 5432,
    database: sourceEnv.PGDATABASE ?? 'manfund_synthetic',
    user: sourceEnv.WORKER_PGUSER ?? sourceEnv.PGUSER ?? 'mf_processor',
    password: sourceEnv.WORKER_PGPASSWORD ?? sourceEnv.PGPASSWORD,
    ssl,
    max: 2,
  };
}

function isCandidateRetentionHeld(candidate) {
  if (!candidate || typeof candidate !== 'object') return true;
  if (candidate.appealHeld === true || candidate.appeal_held === true) return true;
  const st = String(candidate.retentionCaseStatus ?? candidate.caseStatus ?? '').trim().toUpperCase();
  return st === 'ACTIVE' || st === 'APPEAL_HELD';
}

export async function runArchiveRetention(rawConfig = {}, { pool, objectStorage = null, env = process.env } = {}) {
  const config = validateRetentionConfig(rawConfig);
  if (!pool || typeof pool.query !== 'function') {
    throw new Error('PG_POOL_REQUIRED');
  }

  const apply = Boolean(config.apply) && !config.dryRun;
  const summary = {
    ok: true,
    mode: apply ? 'apply' : 'dry-run',
    auditRetentionDays: config.auditRetentionDays,
    retentionDays: config.retentionDays,
    quarantineRetentionDays: config.quarantineRetentionDays,
    partitions: {
      enabled: Boolean(config.ensurePartitions || config.dropPartitions),
      ensuredCount: 0,
      plannedMonthsAhead: config.ensurePartitions ? config.monthsAhead : 0,
      dropped: [],
    },
    archived: {
      enabled: Boolean(config.archiveRows),
      auditArchived: 0,
      rateLimitArchived: 0,
      notificationsArchived: 0,
    },
    mediaGc: {
      enabled: Boolean(config.mediaGc),
      candidateCount: 0,
      candidateIds: [],
      purgedCount: 0,
      purgedMediaIds: [],
      purgedS3Keys: [],
      s3DeletedKeys: [],
      skippedHeldIds: [],
    },
    mviews: {
      enabled: Boolean(config.refreshMviews),
      refreshed: [],
      planned: [],
    },
  };

  if (config.ensurePartitions && apply) {
    const { rows: [row] } = await pool.query(
      'SELECT mf_platform.ensure_monthly_partitions($1) AS created',
      [config.monthsAhead],
    );
    summary.partitions.ensuredCount = Number(row?.created ?? 0);
  }

  if (config.archiveRows && apply) {
    const { rows: [row] } = await pool.query(
      'SELECT mf_platform.archive_old_rows($1, $2) AS res',
      [config.auditRetentionDays, config.retentionDays],
    );
    const res = row?.res ?? {};
    summary.archived.auditArchived = Number(res.auditArchived ?? 0);
    summary.archived.rateLimitArchived = Number(res.rateLimitArchived ?? 0);
    summary.archived.notificationsArchived = Number(res.notificationsArchived ?? 0);
  }

  if (config.dropPartitions) {
    for (const table of PARTITIONED_LOG_TABLES) {
      const retainDays = CERT_IN_180D_TABLES.has(table)
        ? config.auditRetentionDays
        : config.retentionDays;
      if (CERT_IN_180D_TABLES.has(table) && retainDays < CERT_IN_AUDIT_FLOOR_DAYS) {
        const err = new Error('CERT_IN_180D_FLOOR_VIOLATION');
        err.code = 'CERT_IN_180D_FLOOR_VIOLATION';
        throw err;
      }
      if (apply) {
        const { rows: [row] } = await pool.query(
          'SELECT mf_platform.drop_expired_partitions($1, $2) AS res',
          [table, retainDays],
        );
        const dropped = Array.isArray(row?.res?.droppedPartitions) ? row.res.droppedPartitions : [];
        summary.partitions.dropped.push(...dropped);
      }
    }
  }

  if (config.mediaGc) {
    const { rows: [row] } = await pool.query(
      'SELECT mf_uploads.list_expired_gc_candidates($1, $2) AS res',
      [config.quarantineRetentionDays, config.gcLimit],
    );
    const candidates = Array.isArray(row?.res?.candidates) ? row.res.candidates : [];
    const eligibleIds = [];
    for (const c of candidates) {
      const mediaId = c?.mediaId ?? c?.id;
      if (!mediaId) continue;
      if (isCandidateRetentionHeld(c)) {
        summary.mediaGc.skippedHeldIds.push(mediaId);
        continue;
      }
      eligibleIds.push(mediaId);
    }

    summary.mediaGc.candidateCount = eligibleIds.length;
    summary.mediaGc.candidateIds = eligibleIds;

    if (apply && eligibleIds.length > 0) {
      const { rows: [purgeRow] } = await pool.query(
        'SELECT mf_uploads.purge_expired_quarantine_media($1::uuid[], $2) AS res',
        [eligibleIds, config.quarantineRetentionDays],
      );
      const res = purgeRow?.res ?? {};
      const purgedIds = Array.isArray(res.purgedMediaIds) ? res.purgedMediaIds : [];
      const purgedS3Keys = Array.isArray(res.purgedS3Keys) ? res.purgedS3Keys : [];
      const skippedHeld = Array.isArray(res.skippedHeldIds) ? res.skippedHeldIds : [];

      summary.mediaGc.purgedCount = Number(res.purgedCount ?? purgedIds.length);
      summary.mediaGc.purgedMediaIds = purgedIds;
      summary.mediaGc.purgedS3Keys = purgedS3Keys;
      summary.mediaGc.skippedHeldIds.push(...skippedHeld);

      const storage = objectStorage ?? createObjectStorageAdapter({ env });
      if (storage?.enabled && typeof storage.deleteObject === 'function') {
        for (const key of purgedS3Keys) {
          await storage.deleteObject({ bucketKind: 'quarantine', key });
          summary.mediaGc.s3DeletedKeys.push(key);
        }
      }
    }
  }

  if (config.refreshMviews) {
    // Top-level non-transactional queries: PostgreSQL forbids
    // REFRESH MATERIALIZED VIEW CONCURRENTLY inside explicit transactions/functions.
    for (const view of MATERIALIZED_VIEWS) {
      if (!MATERIALIZED_VIEWS.includes(view)) {
        throw new Error(`INVALID_MATERIALIZED_VIEW:${view}`);
      }
      if (apply) {
        await pool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${view};`);
        summary.mviews.refreshed.push(view);
      } else {
        summary.mviews.planned.push(view);
      }
    }
  }

  return summary;
}

export async function runArchiveRetentionCli(
  argv = process.argv.slice(2),
  {
    env = process.env,
    pool = null,
    objectStorage = null,
    createPoolImpl = null,
    stdout = s => process.stdout.write(`${s}\n`),
    stderr = s => process.stderr.write(`${s}\n`),
  } = {},
) {
  let args;
  try {
    args = parseArchiveRetentionArgs(argv);
    if (args.help) {
      stdout(
        'Usage: node tools/archive-retention.mjs [--dry-run | --apply] [--retention-days <n>] [--audit-retention-days <n>=180] [--quarantine-retention-days <n>=7] [--ensure-partitions] [--archive-rows] [--drop-partitions] [--media-gc] [--refresh-mviews] [--all] [--json]',
      );
      return { exitCode: 0, output: null };
    }
    validateRetentionConfig(args);
  } catch (err) {
    const code = err?.code ?? 'INVALID_RETENTION_ARGS';
    const message = err instanceof Error ? err.message : String(err);
    stderr(JSON.stringify({ ok: false, error: code, message }));
    return { exitCode: 2, output: { ok: false, error: code, message } };
  }

  let ownedPool = null;
  let activePool = pool;
  try {
    if (!activePool) {
      if (typeof createPoolImpl === 'function') {
        ownedPool = createPoolImpl(resolveRetentionPgConfig(env));
      } else {
        const { default: pg } = await import('pg');
        ownedPool = new pg.Pool(resolveRetentionPgConfig(env));
      }
      activePool = ownedPool;
    }

    const output = await runArchiveRetention(args, {
      pool: activePool,
      objectStorage,
      env,
    });
    stdout(JSON.stringify(output));
    return { exitCode: 0, output };
  } finally {
    if (ownedPool && typeof ownedPool.end === 'function') {
      await ownedPool.end();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { exitCode } = await runArchiveRetentionCli(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (err) {
    const code = err?.code ?? 'ARCHIVE_RETENTION_FAILED';
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ ok: false, error: code, message })}\n`);
    process.exitCode = 1;
  }
}
