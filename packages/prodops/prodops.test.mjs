import assert from 'node:assert/strict';
import test from 'node:test';
import { assertConsentNoBiometric, buildEpkExport, classifyExpenseAnomaly } from './prodops.mjs';

test('classifyExpenseAnomaly flags >20% variance as review, never fraud verdict', () => {
  assert.equal(classifyExpenseAnomaly(1000, 1000), 'NONE');
  assert.equal(classifyExpenseAnomaly(1300, 1000), 'REVIEW_REQUIRED_NOT_FRAUD_VERDICT');
  assert.throws(() => classifyExpenseAnomaly(-5, 100), /INVALID_AMOUNT/);
});

test('assertConsentNoBiometric enforces ADR-019', () => {
  assert.throws(() => assertConsentNoBiometric({ consentOptIn: false }), /ATTENDANCE_CONSENT_REQUIRED/);
  assert.throws(() => assertConsentNoBiometric({ consentOptIn: true, biometricRequested: true }), /BIOMETRICS_FORBIDDEN_ADR019/);
  assert.doesNotThrow(() => assertConsentNoBiometric({ consentOptIn: true, biometricRequested: false }));
});

test('buildEpkExport marks pack as evidence only, not legal clearance', () => {
  const epk = buildEpkExport({ projectTitle: 'Monsoon', baselines: [{}], lookbook: [], verifiedCredits: [{}] });
  assert.equal(epk.legalClearanceCertificate, false);
});
