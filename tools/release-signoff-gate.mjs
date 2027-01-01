import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_REQUIRED_APPROVALS = 2;
export const MANDATORY_PREFLIGHT_KEYS = Object.freeze([
  'pg19',
  'dockerParity',
  'zap',
  'axe',
  'backupDrill',
]);

/**
 * Evaluates MF-182 dual-review beta release gate + B09 kill-switch invariants.
 * Mirrors db/migrations/0034_b08_incidents_budgets_release.sql (check_beta_gate),
 * 0035_b09_pilot_ops.sql (evaluate_pilot_kill_switch), and packages/pilot/pilot.mjs.
 */
export function evaluateDualReviewSignoff({
  buildSha,
  enrollmentEnabled = false,
  approvals = [],
  openLeakIncidents = 0,
  recoveryFresh = false,
  budgetPaused = false,
  requiredApprovals = DEFAULT_REQUIRED_APPROVALS,
} = {}) {
  const normalizedSha = typeof buildSha === 'string' ? buildSha.trim() : '';
  const reqCount = Math.max(1, Number(requiredApprovals) || DEFAULT_REQUIRED_APPROVALS);

  if (!normalizedSha) {
    return {
      buildSha: '',
      enrollmentOpen: false,
      validApprovals: 0,
      requiredApprovals: reqCount,
      distinctReviewers: [],
      stopReasons: ['MISSING_BUILD_SHA'],
      reason: 'BETA_GATE_CLOSED',
    };
  }

  const distinctSet = new Set();
  for (const item of Array.isArray(approvals) ? approvals : []) {
    if (!item || item.revoked) continue;
    const itemSha = typeof item.buildSha === 'string' ? item.buildSha.trim() : '';
    const reviewerId =
      typeof item.reviewerId === 'string' ? item.reviewerId.trim().toLowerCase() : '';
    if (!reviewerId || itemSha !== normalizedSha) continue;
    distinctSet.add(reviewerId);
  }
  const distinctReviewers = [...distinctSet];

  const stopReasons = [];
  if (!enrollmentEnabled) stopReasons.push('ENROLLMENT_DISABLED');
  if (distinctReviewers.length < reqCount) stopReasons.push('INSUFFICIENT_APPROVALS');
  if (
    typeof openLeakIncidents !== 'number' ||
    !Number.isInteger(openLeakIncidents) ||
    openLeakIncidents < 0
  ) {
    stopReasons.push('INVALID_OPEN_LEAK_COUNT');
  } else if (openLeakIncidents > 0) {
    stopReasons.push('OPEN_LEAK_INCIDENT');
  }
  if (!recoveryFresh) stopReasons.push('RECOVERY_CHECK_STALE_OR_MISSING');
  if (budgetPaused) stopReasons.push('COHORT_HIGH_WATERMARK_PAUSED');

  const enrollmentOpen = stopReasons.length === 0;
  return {
    buildSha: normalizedSha,
    enrollmentOpen,
    validApprovals: distinctReviewers.length,
    requiredApprovals: reqCount,
    distinctReviewers,
    stopReasons,
    reason: enrollmentOpen ? 'APPROVED' : 'BETA_GATE_CLOSED',
  };
}

/**
 * Validates an MF-182 JSON release signoff record against schema and preflight invariants.
 */
export function validateSignoffRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, errors: ['SIGNOFF_RECORD_MUST_BE_OBJECT'] };
  }

  const buildSha = typeof record.buildSha === 'string' ? record.buildSha.trim() : '';
  if (buildSha.length < 7 || buildSha.length > 64 || /\s/.test(buildSha)) {
    errors.push('INVALID_BUILD_SHA');
  }

  if (
    typeof record.generatedAtUtc !== 'string' ||
    !Number.isFinite(Date.parse(record.generatedAtUtc))
  ) {
    errors.push('INVALID_GENERATED_AT_UTC');
  }

  if (typeof record.rollbackOwner !== 'string' || record.rollbackOwner.trim().length === 0) {
    errors.push('MISSING_ROLLBACK_OWNER');
  }

  const requiredApprovals = Math.max(
    DEFAULT_REQUIRED_APPROVALS,
    typeof record.requiredApprovals === 'number' && Number.isInteger(record.requiredApprovals)
      ? record.requiredApprovals
      : DEFAULT_REQUIRED_APPROVALS,
  );
  const activeReviewers = new Set();

  if (!Array.isArray(record.approvals)) {
    errors.push('APPROVALS_MUST_BE_ARRAY');
  } else {
    const seenReviewers = new Set();
    for (let i = 0; i < record.approvals.length; i += 1) {
      const a = record.approvals[i];
      const reviewerId =
        typeof a?.reviewerId === 'string' ? a.reviewerId.trim().toLowerCase() : '';
      const roleLabel = typeof a?.roleLabel === 'string' ? a.roleLabel.trim() : '';
      const approvalSha = typeof a?.buildSha === 'string' ? a.buildSha.trim() : '';
      const revoked = Boolean(a?.revoked);
      if (!reviewerId) {
        errors.push(`APPROVAL_${i}_MISSING_REVIEWER_ID`);
      } else if (seenReviewers.has(reviewerId)) {
        errors.push(`DUPLICATE_REVIEWER_ID:${reviewerId}`);
      } else {
        seenReviewers.add(reviewerId);
      }
      if (roleLabel.length < 2 || roleLabel.length > 60) {
        errors.push(`APPROVAL_${i}_INVALID_ROLE_LABEL`);
      }
      if (!approvalSha || (buildSha && approvalSha !== buildSha)) {
        errors.push(`APPROVAL_${i}_BUILD_SHA_MISMATCH`);
      }
      if (!revoked && reviewerId && buildSha && approvalSha === buildSha) {
        activeReviewers.add(reviewerId);
      }
    }
  }

  if (record.enrollmentEnabled === true && activeReviewers.size < requiredApprovals) {
    errors.push(`INSUFFICIENT_ACTIVE_APPROVALS:${activeReviewers.size}/${requiredApprovals}`);
  }

  const preflight = record.preflightChecks;
  if (!preflight || typeof preflight !== 'object' || Array.isArray(preflight)) {
    errors.push('MISSING_PREFLIGHT_CHECKS');
  } else {
    for (const key of MANDATORY_PREFLIGHT_KEYS) {
      const status = typeof preflight[key] === 'string' ? preflight[key].trim().toUpperCase() : '';
      if (!status) {
        errors.push(`MISSING_PREFLIGHT_${key}`);
      } else if (record.enrollmentEnabled === true && status !== 'PASS') {
        errors.push(`PREFLIGHT_NOT_PASSED:${key}=${status}`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function parseCliArgs(argv) {
  const opts = {
    sha: '',
    signoffPath: '',
    requireOpen: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--sha' && argv[i + 1]) {
      opts.sha = argv[++i];
    } else if (arg === '--signoff' && argv[i + 1]) {
      opts.signoffPath = argv[++i];
    } else if (arg === '--require-open') {
      opts.requireOpen = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`UNKNOWN_ARG: ${arg}`);
    }
  }
  return opts;
}

if (import.meta.main) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (!opts.sha || !opts.sha.trim()) {
      throw new Error('MISSING_REQUIRED_FLAG: --sha <buildSha>');
    }
    const targetSha = opts.sha.trim();
    let evaluation;
    let validation = { ok: true, errors: [] };

    if (opts.signoffPath) {
      const raw = readFileSync(path.resolve(opts.signoffPath), 'utf8');
      const record = JSON.parse(raw);
      validation = validateSignoffRecord(record);
      if (typeof record?.buildSha === 'string' && record.buildSha.trim() !== targetSha) {
        validation.ok = false;
        validation.errors.push(`TARGET_SHA_MISMATCH:${record.buildSha.trim()}!=${targetSha}`);
      }
      evaluation = evaluateDualReviewSignoff({
        buildSha: targetSha,
        enrollmentEnabled: Boolean(record?.enrollmentEnabled),
        approvals: record?.approvals ?? [],
        openLeakIncidents: record?.openLeakIncidents === undefined ? 0 : record.openLeakIncidents,
        recoveryFresh: Boolean(record?.recoveryFresh),
        budgetPaused: Boolean(record?.budgetPaused),
        requiredApprovals: Number(record?.requiredApprovals ?? DEFAULT_REQUIRED_APPROVALS),
      });
    } else {
      evaluation = evaluateDualReviewSignoff({ buildSha: targetSha });
    }

    const ok = validation.ok && (!opts.requireOpen || evaluation.enrollmentOpen);
    const output = { ok, validation, evaluation };
    if (opts.json) {
      console.log(JSON.stringify(output, null, 2));
    } else {
      console.log(
        `${ok ? 'PASS' : 'FAIL'} mf182-gate sha=${evaluation.buildSha} reason=${evaluation.reason} approvals=${evaluation.validApprovals}/${evaluation.requiredApprovals} open=${evaluation.enrollmentOpen}`,
      );
    }
    if (!ok) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
