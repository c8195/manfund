import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CERT_IN_AUDIT_FLOOR_DAYS,
  MATERIALIZED_VIEWS,
  PARTITIONED_LOG_TABLES,
  parseArchiveRetentionArgs,
  resolveRetentionPgConfig,
  runArchiveRetention,
  runArchiveRetentionCli,
  validateRetentionConfig,
} from './archive-retention.mjs';

function createMockPool({ gcCandidates = [], purgeResult = null } = {}) {
  const queries = [];
  const pool = {
    queries,
    async query(sql, params = []) {
      queries.push({ sql: String(sql), params });
      if (sql.includes('BEGIN') || sql.includes('COMMIT')) {
        throw new Error(`UNEXPECTED_TRANSACTION_WRAPPER: ${sql}`);
      }
      if (sql.includes('mf_platform.ensure_monthly_partitions')) {
        return { rows: [{ created: 4 }] };
      }
      if (sql.includes('mf_platform.archive_old_rows')) {
        return {
          rows: [{
            res: {
              auditArchived: 12,
              rateLimitArchived: 34,
              notificationsArchived: 5,
            },
          }],
        };
      }
      if (sql.includes('mf_platform.drop_expired_partitions')) {
        const [table] = params;
        return {
          rows: [{
            res: {
              table,
              droppedPartitions: table === 'mf_governance.rate_limit_hit_log'
                ? ['mf_governance.rate_limit_hit_log_p_2025_01']
                : [],
            },
          }],
        };
      }
      if (sql.includes('mf_uploads.list_expired_gc_candidates')) {
        return {
          rows: [{
            res: {
              candidates: gcCandidates,
            },
          }],
        };
      }
      if (sql.includes('mf_uploads.purge_expired_quarantine_media')) {
        return {
          rows: [{
            res: purgeResult ?? {
              purgedCount: params[0]?.length ?? 0,
              purgedMediaIds: params[0] ?? [],
              purgedS3Keys: [],
              skippedHeldIds: [],
            },
          }],
        };
      }
      if (sql.startsWith('REFRESH MATERIALIZED VIEW CONCURRENTLY')) {
        return { rows: [] };
      }
      throw new Error(`UNEXPECTED_SQL: ${sql}`);
    },
  };
  return pool;
}

test('parseArchiveRetentionArgs defaults to safe dry-run with 180d CERT-In audit floor and all tasks', () => {
  const args = parseArchiveRetentionArgs([]);
  assert.equal(args.dryRun, true);
  assert.equal(args.apply, false);
  assert.equal(args.auditRetentionDays, CERT_IN_AUDIT_FLOOR_DAYS);
  assert.equal(args.retentionDays, 90);
  assert.equal(args.quarantineRetentionDays, 7);
  assert.equal(args.ensurePartitions, true);
  assert.equal(args.archiveRows, true);
  assert.equal(args.dropPartitions, true);
  assert.equal(args.mediaGc, true);
  assert.equal(args.refreshMviews, true);
});

test('parseArchiveRetentionArgs scopes selective task flags and rejects conflicting modes', () => {
  const mediaOnly = parseArchiveRetentionArgs(['--apply', '--media-gc', '--quarantine-retention-days=14']);
  assert.equal(mediaOnly.apply, true);
  assert.equal(mediaOnly.dryRun, false);
  assert.equal(mediaOnly.mediaGc, true);
  assert.equal(mediaOnly.refreshMviews, false);
  assert.equal(mediaOnly.archiveRows, false);
  assert.equal(mediaOnly.quarantineRetentionDays, 14);

  assert.throws(() => parseArchiveRetentionArgs(['--dry-run', '--apply']), /CONFLICTING_MODE_FLAGS/);
  assert.throws(() => parseArchiveRetentionArgs(['--unknown-flag']), /UNKNOWN_ARGUMENT/);
});

test('validateRetentionConfig and CLI enforce CERT-In 180-day floor before DB access', async () => {
  assert.throws(
    () => validateRetentionConfig({ auditRetentionDays: 179 }),
    err => err?.code === 'CERT_IN_180D_FLOOR_VIOLATION',
  );
  assert.throws(
    () => validateRetentionConfig({ auditRetentionDays: 0 }),
    err => err?.code === 'CERT_IN_180D_FLOOR_VIOLATION',
  );

  let poolCreated = false;
  const stderrLines = [];
  const res = await runArchiveRetentionCli(
    ['--apply', '--audit-retention-days', '90'],
    {
      createPoolImpl: () => {
        poolCreated = true;
        return createMockPool();
      },
      stderr: line => stderrLines.push(line),
    },
  );
  assert.equal(poolCreated, false);
  assert.equal(res.exitCode, 2);
  assert.equal(res.output?.error, 'CERT_IN_180D_FLOOR_VIOLATION');
  assert.match(stderrLines.join('\n'), /CERT_IN_180D_FLOOR_VIOLATION/);
});

test('runArchiveRetention dry-run performs zero mutations and plans MV refreshes', async () => {
  const pool = createMockPool({
    gcCandidates: [
      { mediaId: '11111111-1111-4111-8111-111111111111', scanStatus: 'QUARANTINED_MALWARE' },
      { mediaId: '22222222-2222-4222-8222-222222222222', appealHeld: true, retentionCaseStatus: 'APPEAL_HELD' },
    ],
  });

  const summary = await runArchiveRetention(
    parseArchiveRetentionArgs(['--dry-run']),
    { pool },
  );

  assert.equal(summary.mode, 'dry-run');
  assert.equal(summary.partitions.ensuredCount, 0);
  assert.equal(summary.archived.auditArchived, 0);
  assert.deepEqual(summary.mediaGc.candidateIds, ['11111111-1111-4111-8111-111111111111']);
  assert.deepEqual(summary.mediaGc.skippedHeldIds, ['22222222-2222-4222-8222-222222222222']);
  assert.equal(summary.mediaGc.purgedCount, 0);
  assert.deepEqual(summary.mviews.refreshed, []);
  assert.deepEqual(summary.mviews.planned, [...MATERIALIZED_VIEWS]);
  assert.equal(pool.queries.length, 1);
  assert.match(pool.queries[0].sql, /list_expired_gc_candidates/);
});

test('runArchiveRetention apply executes partition maintenance, 180d floor, GC S3 cleanup, and non-transactional CONCURRENTLY MV refreshes', async () => {
  const idClean = '11111111-1111-4111-8111-111111111111';
  const idHeld = '22222222-2222-4222-8222-222222222222';
  const pool = createMockPool({
    gcCandidates: [
      { mediaId: idClean, storageBackend: 's3', quarantineKey: 'quarantine/expired-1.bin' },
      { mediaId: idHeld, retentionCaseStatus: 'ACTIVE' },
    ],
    purgeResult: {
      purgedCount: 1,
      purgedMediaIds: [idClean],
      purgedS3Keys: ['quarantine/expired-1.bin'],
      skippedHeldIds: [],
    },
  });

  const deletedS3 = [];
  const mockStorage = {
    enabled: true,
    async deleteObject(arg) {
      deletedS3.push(arg);
      return { deleted: true };
    },
  };

  const summary = await runArchiveRetention(
    parseArchiveRetentionArgs(['--apply', '--audit-retention-days=365', '--retention-days=60', '--quarantine-retention-days=7']),
    { pool, objectStorage: mockStorage },
  );

  assert.equal(summary.mode, 'apply');
  assert.equal(summary.partitions.ensuredCount, 4);
  assert.equal(summary.archived.auditArchived, 12);
  assert.equal(summary.archived.rateLimitArchived, 34);
  assert.equal(summary.archived.notificationsArchived, 5);
  assert.deepEqual(summary.partitions.dropped, ['mf_governance.rate_limit_hit_log_p_2025_01']);
  assert.equal(summary.mediaGc.purgedCount, 1);
  assert.deepEqual(summary.mediaGc.purgedMediaIds, [idClean]);
  assert.deepEqual(summary.mediaGc.skippedHeldIds, [idHeld]);
  assert.deepEqual(deletedS3, [{ bucketKind: 'quarantine', key: 'quarantine/expired-1.bin' }]);
  assert.deepEqual(summary.mviews.refreshed, [...MATERIALIZED_VIEWS]);

  const dropCalls = pool.queries.filter(q => q.sql.includes('drop_expired_partitions'));
  assert.equal(dropCalls.length, PARTITIONED_LOG_TABLES.length);
  assert.deepEqual(dropCalls.find(q => q.params[0] === 'mf_platform.audit_event_archive')?.params, ['mf_platform.audit_event_archive', 365]);
  assert.deepEqual(dropCalls.find(q => q.params[0] === 'mf_platform.realtime_event_log')?.params, ['mf_platform.realtime_event_log', 365]);
  assert.deepEqual(dropCalls.find(q => q.params[0] === 'mf_governance.rate_limit_hit_log')?.params, ['mf_governance.rate_limit_hit_log', 60]);
  assert.deepEqual(dropCalls.find(q => q.params[0] === 'mf_hiring.notification_archive')?.params, ['mf_hiring.notification_archive', 60]);

  const refreshCalls = pool.queries.filter(q => q.sql.startsWith('REFRESH MATERIALIZED VIEW CONCURRENTLY'));
  assert.equal(refreshCalls.length, 3);
  for (const q of pool.queries) {
    assert.equal(/\b(BEGIN|COMMIT)\b/i.test(q.sql), false);
  }
});

test('resolveRetentionPgConfig supports env-driven port 5432, WORKER_DATABASE_URL, and live TLS', () => {
  const localCfg = resolveRetentionPgConfig({ PGHOST: '127.0.0.1', PGPORT: '5432' });
  assert.equal(localCfg.host, '127.0.0.1');
  assert.equal(localCfg.port, 5432);
  assert.equal(localCfg.user, 'mf_processor');
  assert.equal(localCfg.ssl, false);

  const liveCfg = resolveRetentionPgConfig({
    MANFUND_MODE: 'live',
    WORKER_DATABASE_URL: 'postgres://mf_processor@db.internal:5432/manfund',
  });
  assert.equal(liveCfg.connectionString, 'postgres://mf_processor@db.internal:5432/manfund');
  assert.deepEqual(liveCfg.ssl, { rejectUnauthorized: true });
});
