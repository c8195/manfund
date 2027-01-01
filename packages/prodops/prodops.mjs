/**
 * Pure domain helpers for Phase L3: Non-Transactional Vault Ops, Expenses,
 * Consent-First Attendance (ADR-019: zero biometrics), Doc Change Approvals (MF-134),
 * and EPK export marker.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DOC_APPROVAL_DECISIONS = Object.freeze(['APPROVED', 'REJECTED']);

export function classifyExpenseAnomaly(amount, plannedAmount) {
  const amt = Number(amount);
  const plan = Number(plannedAmount);
  if (!Number.isFinite(amt) || amt <= 0) throw new Error('INVALID_AMOUNT');
  if (Number.isFinite(plan) && plan > 0 && amt > plan * 1.2) {
    return 'REVIEW_REQUIRED_NOT_FRAUD_VERDICT';
  }
  return 'NONE';
}

export function assertConsentNoBiometric({ consentOptIn, biometricRequested }) {
  if (consentOptIn !== true) throw new Error('ATTENDANCE_CONSENT_REQUIRED');
  if (biometricRequested === true) throw new Error('BIOMETRICS_FORBIDDEN_ADR019');
}

export function validateDocChangeApprovalInput({ projectId, documentId, changeSummary } = {}) {
  const pid = String(projectId ?? '').trim();
  const did = String(documentId ?? '').trim();
  if (!UUID_RE.test(pid) || !UUID_RE.test(did)) {
    throw new Error('INVALID_ID');
  }
  if (typeof changeSummary !== 'string' || changeSummary.trim().length < 5 || changeSummary.trim().length > 4000) {
    throw new Error('INVALID_CHANGE_SUMMARY');
  }
  return {
    projectId: pid,
    documentId: did,
    changeSummary: changeSummary.trim(),
  };
}

export function validateDocApprovalDecision({ approvalId, decision } = {}) {
  const aid = String(approvalId ?? '').trim();
  if (!UUID_RE.test(aid)) {
    throw new Error('INVALID_ID');
  }
  const normalized = String(decision ?? '').trim().toUpperCase();
  if (!DOC_APPROVAL_DECISIONS.includes(normalized)) {
    throw new Error('INVALID_DECISION');
  }
  return {
    approvalId: aid,
    decision: normalized,
  };
}

export function buildEpkExport({ projectTitle, baselines, lookbook, verifiedCredits }) {
  return {
    exportType: 'EPK_CHAIN_OF_TITLE_EVIDENCE_ONLY',
    legalClearanceCertificate: false,
    disclaimer: 'Compiled evidence pack for buyer review only — not a legal clearance certificate.',
    projectTitle,
    baselinesCount: baselines.length,
    lookbookCount: lookbook.length,
    verifiedCreditsCount: verifiedCredits.length,
    exportedAt: new Date().toISOString(),
  };
}
