import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_REQUIRED_APPROVALS,
  evaluateDualReviewSignoff,
  validateSignoffRecord,
} from './release-signoff-gate.mjs';

test('evaluateDualReviewSignoff defaults to closed BETA_GATE_CLOSED', () => {
  assert.equal(DEFAULT_REQUIRED_APPROVALS, 2);

  const emptySha = evaluateDualReviewSignoff({ buildSha: '' });
  assert.equal(emptySha.enrollmentOpen, false);
  assert.equal(emptySha.reason, 'BETA_GATE_CLOSED');
  assert.deepEqual(emptySha.stopReasons, ['MISSING_BUILD_SHA']);

  const closed = evaluateDualReviewSignoff({ buildSha: '24adcbe' });
  assert.equal(closed.enrollmentOpen, false);
  assert.equal(closed.reason, 'BETA_GATE_CLOSED');
  assert.equal(closed.validApprovals, 0);
  assert.ok(closed.stopReasons.includes('ENROLLMENT_DISABLED'));
  assert.ok(closed.stopReasons.includes('INSUFFICIENT_APPROVALS'));
  assert.ok(closed.stopReasons.includes('RECOVERY_CHECK_STALE_OR_MISSING'));
});

test('evaluateDualReviewSignoff deduplicates same reviewer, rejects SHA mismatch & revoked approvals, and enforces kill-switch', () => {
  const dupReviewer = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-1', roleLabel: 'Security Lead', buildSha: '24adcbe' },
    ],
  });
  assert.equal(dupReviewer.validApprovals, 1);
  assert.equal(dupReviewer.enrollmentOpen, false);
  assert.ok(dupReviewer.stopReasons.includes('INSUFFICIENT_APPROVALS'));

  const shaMismatch = evaluateDualReviewSignoff({
    buildSha: '9999999',
    enrollmentEnabled: true,
    recoveryFresh: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security Lead', buildSha: '9999999' },
    ],
  });
  assert.equal(shaMismatch.validApprovals, 1);
  assert.equal(shaMismatch.enrollmentOpen, false);

  const revoked = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security Lead', buildSha: '24adcbe', revoked: true },
    ],
  });
  assert.equal(revoked.validApprovals, 1);
  assert.equal(revoked.enrollmentOpen, false);

  const leakOpen = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    openLeakIncidents: 1,
    budgetPaused: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security Lead', buildSha: '24adcbe' },
    ],
  });
  assert.equal(leakOpen.enrollmentOpen, false);
  assert.deepEqual(leakOpen.stopReasons, ['OPEN_LEAK_INCIDENT', 'COHORT_HIGH_WATERMARK_PAUSED']);
});

test('evaluateDualReviewSignoff opens gate only with 2 distinct matching approvals, enabled flag, fresh recovery, zero leaks, and budget headroom', () => {
  const opened = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    openLeakIncidents: 0,
    budgetPaused: false,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security Reviewer', buildSha: '24adcbe' },
    ],
  });
  assert.equal(opened.enrollmentOpen, true);
  assert.equal(opened.validApprovals, 2);
  assert.deepEqual(opened.distinctReviewers, ['rev-1', 'rev-2']);
  assert.deepEqual(opened.stopReasons, []);
  assert.equal(opened.reason, 'APPROVED');
});

test('validateSignoffRecord enforces SHA match, unique reviewers, and PASS preflights before enrollmentEnabled=true', () => {
  const validClosed = validateSignoffRecord({
    buildSha: '24adcbe',
    generatedAtUtc: '2026-12-29T08:00:00Z',
    rollbackOwner: 'Founder',
    enrollmentEnabled: false,
    approvals: [],
    preflightChecks: {
      pg19: 'NOT_RUN',
      dockerParity: 'NOT_RUN',
      zap: 'NOT_RUN',
      axe: 'NOT_RUN',
      backupDrill: 'NOT_RUN',
    },
  });
  assert.equal(validClosed.ok, true);

  const openWithNotRun = validateSignoffRecord({
    buildSha: '24adcbe',
    generatedAtUtc: '2026-12-29T08:00:00Z',
    rollbackOwner: 'Founder',
    enrollmentEnabled: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security', buildSha: '24adcbe' },
    ],
    preflightChecks: {
      pg19: 'PASS',
      dockerParity: 'PASS',
      zap: 'NOT_RUN',
      axe: 'PASS',
      backupDrill: 'PASS',
    },
  });
  assert.equal(openWithNotRun.ok, false);
  assert.ok(openWithNotRun.errors.includes('PREFLIGHT_NOT_PASSED:zap=NOT_RUN'));

  const dupAndMismatch = validateSignoffRecord({
    buildSha: '24adcbe',
    generatedAtUtc: '2026-12-29T08:00:00Z',
    rollbackOwner: 'Founder',
    enrollmentEnabled: false,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-1', roleLabel: 'Security', buildSha: 'deadbeef' },
    ],
    preflightChecks: {
      pg19: 'PASS',
      dockerParity: 'PASS',
      zap: 'PASS',
      axe: 'PASS',
      backupDrill: 'PASS',
    },
  });
  assert.equal(dupAndMismatch.ok, false);
  assert.ok(dupAndMismatch.errors.includes('DUPLICATE_REVIEWER_ID:rev-1'));
  assert.ok(dupAndMismatch.errors.includes('APPROVAL_1_BUILD_SHA_MISMATCH'));
});

test('regression: case-variant reviewerId/UUID deduplicates and rejects duplicates, invalid openLeakIncidents fails closed, and revoked approval cannot satisfy enrollmentEnabled=true', () => {
  const caseDupEval = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    approvals: [
      { reviewerId: 'Rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: ' rev-1 ', roleLabel: 'Security Lead', buildSha: '24adcbe' },
    ],
  });
  assert.equal(caseDupEval.validApprovals, 1);
  assert.deepEqual(caseDupEval.distinctReviewers, ['rev-1']);
  assert.equal(caseDupEval.enrollmentOpen, false);
  assert.ok(caseDupEval.stopReasons.includes('INSUFFICIENT_APPROVALS'));

  const uuidCaseDupEval = evaluateDualReviewSignoff({
    buildSha: '24adcbe',
    enrollmentEnabled: true,
    recoveryFresh: true,
    approvals: [
      { reviewerId: 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef', roleLabel: 'Security Lead', buildSha: '24adcbe' },
    ],
  });
  assert.equal(uuidCaseDupEval.validApprovals, 1);
  assert.equal(uuidCaseDupEval.enrollmentOpen, false);

  const caseDupRecord = validateSignoffRecord({
    buildSha: '24adcbe',
    generatedAtUtc: '2026-12-29T08:00:00Z',
    rollbackOwner: 'Founder',
    enrollmentEnabled: false,
    approvals: [
      { reviewerId: 'Rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-1', roleLabel: 'Security', buildSha: '24adcbe' },
      { reviewerId: 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF', roleLabel: 'Ops', buildSha: '24adcbe' },
      { reviewerId: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef', roleLabel: 'QA', buildSha: '24adcbe' },
    ],
    preflightChecks: {
      pg19: 'PASS',
      dockerParity: 'PASS',
      zap: 'PASS',
      axe: 'PASS',
      backupDrill: 'PASS',
    },
  });
  assert.equal(caseDupRecord.ok, false);
  assert.ok(caseDupRecord.errors.includes('DUPLICATE_REVIEWER_ID:rev-1'));
  assert.ok(
    caseDupRecord.errors.includes('DUPLICATE_REVIEWER_ID:a1b2c3d4-e5f6-4789-abcd-0123456789ef'),
  );

  for (const badLeakCount of ['invalid', -1, 1.5, Number.NaN, null]) {
    const invalidLeak = evaluateDualReviewSignoff({
      buildSha: '24adcbe',
      enrollmentEnabled: true,
      recoveryFresh: true,
      openLeakIncidents: badLeakCount,
      approvals: [
        { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
        { reviewerId: 'rev-2', roleLabel: 'Security Lead', buildSha: '24adcbe' },
      ],
    });
    assert.equal(invalidLeak.enrollmentOpen, false);
    assert.equal(invalidLeak.reason, 'BETA_GATE_CLOSED');
    assert.ok(invalidLeak.stopReasons.includes('INVALID_OPEN_LEAK_COUNT'));
  }

  const revokedOpenRecord = validateSignoffRecord({
    buildSha: '24adcbe',
    generatedAtUtc: '2026-12-29T08:00:00Z',
    rollbackOwner: 'Founder',
    enrollmentEnabled: true,
    approvals: [
      { reviewerId: 'rev-1', roleLabel: 'Founder', buildSha: '24adcbe' },
      { reviewerId: 'rev-2', roleLabel: 'Security', buildSha: '24adcbe', revoked: true },
    ],
    preflightChecks: {
      pg19: 'PASS',
      dockerParity: 'PASS',
      zap: 'PASS',
      axe: 'PASS',
      backupDrill: 'PASS',
    },
  });
  assert.equal(revokedOpenRecord.ok, false);
  assert.ok(revokedOpenRecord.errors.includes('INSUFFICIENT_ACTIVE_APPROVALS:1/2'));
});
