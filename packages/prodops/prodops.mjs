/**
 * Pure domain helpers for Phase L3: Non-Transactional Vault Ops, Expenses,
 * Consent-First Attendance (ADR-019: zero biometrics), and EPK export marker.
 */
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
