import assert from 'node:assert/strict';
import test from 'node:test';
import { createConsentGate } from './age-consent.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');

test('AT-MF-010 allows declining marketing while accepting required terms, and blocks underage fixtures from evidence capture', () => {
  const gate = createConsentGate({ minAge: 18, currentTermsVersion: '2026-12-v1' });

  // Adult accepts required terms and declines optional marketing -> registration continues
  const adult = gate.recordEligibilityAndConsent({
    accountId: 'acc_adult',
    isAdultConfirmed: true,
    ageYears: 24,
    consents: [
      { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
      { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      { purpose: 'marketing', noticeVersion: '2026-12-v1', granted: false },
    ],
    now: T0,
  });
  assert.equal(adult.eligibleForRegistration, true);
  assert.equal(adult.eligibleForEvidenceCapture, true);
  assert.equal(adult.choices.length, 3);
  assert.equal(adult.choices.find(c => c.purpose === 'marketing').granted, false);
  assert.ok(adult.choices.every(c => c.recordedAt === T0 && c.noticeVersion === '2026-12-v1'));

  // Missing required consent blocks registration
  assert.throws(
    () =>
      gate.recordEligibilityAndConsent({
        accountId: 'acc_no_terms',
        isAdultConfirmed: true,
        ageYears: 21,
        consents: [{ purpose: 'marketing', noticeVersion: '2026-12-v1', granted: true }],
        now: T0,
      }),
    /REQUIRED_CONSENT_MISSING/,
  );

  // Underage fixture cannot progress to evidence capture
  const minor = gate.recordEligibilityAndConsent({
    accountId: 'acc_minor',
    isAdultConfirmed: false,
    ageYears: 16,
    consents: [
      { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
      { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
    ],
    now: T0,
  });
  assert.equal(minor.eligibleForRegistration, false);
  assert.equal(minor.eligibleForEvidenceCapture, false);
  assert.throws(() => gate.assertCanCaptureEvidence('acc_minor'), /AGE_GATE_BLOCKED/);
  assert.doesNotThrow(() => gate.assertCanCaptureEvidence('acc_adult'));
});
