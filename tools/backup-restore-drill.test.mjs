import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDisposableClusterSafety,
  buildTombstoneReplayPlan,
  runBackupRestoreDrill,
  SAFE_DRILL_DATABASE,
  VALID_TOMBSTONE_SUBJECT_TYPES,
  verifyDrillArtifacts,
} from './backup-restore-drill.mjs';
import { buildBackupManifest, RTO_SLA_MS } from './backup-verify.mjs';

test('assertDisposableClusterSafety accepts loopback manfund_synthetic and rejects local-db, remote hosts, and non-synthetic DBs', () => {
  assert.equal(SAFE_DRILL_DATABASE, 'manfund_synthetic');

  const ok = assertDisposableClusterSafety({
    host: '127.0.0.1',
    database: 'manfund_synthetic',
    dataDir: 'C:\\Users\\Admin\\AppData\\Local\\Temp\\manfund-restore-test',
  });
  assert.equal(ok.ok, true);

  assert.throws(
    () =>
      assertDisposableClusterSafety({
        host: '127.0.0.1',
        database: 'manfund_synthetic',
        dataDir: 'C:\\Users\\Admin\\AppData\\Local\\MAN-FUND\\local-db',
      }),
    /GUARD_LOCAL_DB_UNTOUCHED/,
  );

  assert.throws(
    () =>
      assertDisposableClusterSafety({
        host: 'db.prod.example.invalid',
        database: 'manfund_synthetic',
      }),
    /NON_LOOPBACK_HOST_FORBIDDEN/,
  );

  assert.throws(
    () =>
      assertDisposableClusterSafety({
        host: '127.0.0.1',
        database: 'manfund_live',
      }),
    /NON_SYNTHETIC_DATABASE_FORBIDDEN/,
  );
});

test('buildTombstoneReplayPlan validates 0033 subject types and emits ordered replay + security invariant SQL', () => {
  assert.deepEqual([...VALID_TOMBSTONE_SUBJECT_TYPES], [
    'ACCOUNT',
    'PORTFOLIO_ITEM',
    'EVIDENCE',
    'DRAFT',
  ]);

  const plan = buildTombstoneReplayPlan([
    {
      subjectType: 'ACCOUNT',
      subjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      reason: "User's erasure request",
    },
    {
      subjectType: 'EVIDENCE',
      subjectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      reason: 'Purge quarantine item',
    },
  ]);

  assert.equal(plan.tombstoneCount, 2);
  assert.equal(plan.insertStatements.length, 2);
  assert.match(plan.insertStatements[0], /User''s erasure request/);
  assert.equal(plan.applyStatement, 'SELECT mf_governance.apply_deletion_tombstones() AS applied_count;');
  assert.ok(plan.verificationQueries.some((q) => q.includes('TRUST_SUSPENDED')));
  assert.ok(plan.verificationQueries.some((q) => q.includes('relforcerowsecurity')));
  assert.ok(plan.verificationQueries.some((q) => q.includes("has_table_privilege('mf_auth'")));
  assert.ok(plan.verificationQueries.some((q) => q.includes('max(version) >= 63')));

  assert.throws(
    () =>
      buildTombstoneReplayPlan([
        {
          subjectType: 'PROJECT',
          subjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          reason: 'Invalid subject type',
        },
      ]),
    /INVALID_TOMBSTONE_SUBJECT_TYPE/,
  );

  assert.throws(
    () =>
      buildTombstoneReplayPlan([
        {
          subjectType: 'ACCOUNT',
          subjectId: 'not-a-uuid',
          reason: 'Invalid UUID',
        },
      ]),
    /INVALID_TOMBSTONE_SUBJECT_ID/,
  );
});

test('verifyDrillArtifacts checks SHA-256 digest, tombstone replay, forced RLS, auth DELETE revocation, and RTO SLA', () => {
  const dumpBytes = Buffer.from('synthetic-pg-dump-payload');
  const nowMs = Date.UTC(2026, 11, 29, 8, 0, 0);
  const manifest = buildBackupManifest({
    backupId: 'test-drill-1',
    buffer: dumpBytes,
    createdAt: new Date(nowMs - 60_000).toISOString(),
    database: SAFE_DRILL_DATABASE,
    schemaVersion: 63,
  });

  const pass = verifyDrillArtifacts({
    manifest,
    dumpBytes,
    rtoMs: 1200,
    nowMs,
    tombstonesExpected: 2,
    tombstonesApplied: 2,
    invariants: {
      rlsForced: true,
      authDeleteRevoked: true,
      erasedAccountSuspended: true,
      schemaVersion: 63,
    },
  });
  assert.equal(pass.ok, true);
  assert.equal(pass.reason, 'OK');

  const digestFail = verifyDrillArtifacts({
    manifest,
    dumpBytes: Buffer.from('tampered-pg-dump-payload'),
    rtoMs: 1200,
    nowMs,
    tombstonesExpected: 1,
    tombstonesApplied: 1,
    invariants: {
      rlsForced: true,
      authDeleteRevoked: true,
      erasedAccountSuspended: true,
      schemaVersion: 63,
    },
  });
  assert.equal(digestFail.ok, false);
  assert.equal(digestFail.reason, 'DIGEST_MISMATCH');

  const incompleteFail = verifyDrillArtifacts({
    manifest,
    dumpBytes,
    rtoMs: 1200,
    nowMs,
    tombstonesExpected: 2,
    tombstonesApplied: 1,
    invariants: {
      rlsForced: true,
      authDeleteRevoked: true,
      erasedAccountSuspended: true,
      schemaVersion: 63,
    },
  });
  assert.equal(incompleteFail.ok, false);
  assert.equal(incompleteFail.reason, 'TOMBSTONE_REPLAY_INCOMPLETE');

  const rlsFail = verifyDrillArtifacts({
    manifest,
    dumpBytes,
    rtoMs: 1200,
    nowMs,
    tombstonesExpected: 1,
    tombstonesApplied: 1,
    invariants: {
      rlsForced: false,
      authDeleteRevoked: true,
      erasedAccountSuspended: true,
      schemaVersion: 63,
    },
  });
  assert.equal(rlsFail.ok, false);
  assert.equal(rlsFail.reason, 'RLS_NOT_FORCED');

  const rtoFail = verifyDrillArtifacts({
    manifest,
    dumpBytes,
    rtoMs: RTO_SLA_MS + 1000,
    nowMs,
    tombstonesExpected: 1,
    tombstonesApplied: 1,
    invariants: {
      rlsForced: true,
      authDeleteRevoked: true,
      erasedAccountSuspended: true,
      schemaVersion: 63,
    },
  });
  assert.equal(rtoFail.ok, false);
  assert.equal(rtoFail.reason, 'RTO_SLA_EXCEEDED');
});

test('runBackupRestoreDrill dry-run completes without launching PG19', async () => {
  const res = await runBackupRestoreDrill({ dryRun: true });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'dry-run');
  assert.equal(res.safety.database, 'manfund_synthetic');
  assert.equal(res.verification.reason, 'OK');
  assert.equal(res.verification.invariants.schemaVersionOk, true);
  assert.equal(res.replayPlan.tombstoneCount, 1);
});
