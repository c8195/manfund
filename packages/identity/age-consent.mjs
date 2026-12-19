const REQUIRED_PURPOSES = ['terms_of_service', 'privacy_notice'];

/**
 * Adult-only age gate and versioned per-purpose consent capture (MF-010).
 * Optional consents (e.g. marketing) may be declined without blocking registration.
 */
export function createConsentGate({ minAge = 18, currentTermsVersion = '2026-12-v1' } = {}) {
  const history = new Map();
  const records = new Map();

  return {
    history(accountId) {
      return structuredClone(history.get(accountId) ?? []);
    },

    recordEligibilityAndConsent({ accountId, isAdultConfirmed, ageYears, consents = [], now = Date.now() }) {
      if (!accountId) throw new Error('ACCOUNT_REQUIRED');
      const byPurpose = new Map();
      const choices = consents.map(c => {
        if (typeof c?.purpose !== 'string' || !c.purpose.trim() || byPurpose.has(c.purpose) ||
            typeof c.noticeVersion !== 'string' || !c.noticeVersion.trim() || typeof c.granted !== 'boolean') {
          throw new Error('INVALID_CONSENT_RECORD');
        }
        const entry = {
          purpose: String(c.purpose),
          noticeVersion: String(c.noticeVersion),
          granted: c.granted,
          recordedAt: now,
        };
        byPurpose.set(entry.purpose, entry);
        return entry;
      });

      for (const reqPurpose of REQUIRED_PURPOSES) {
        const entry = byPurpose.get(reqPurpose);
        if (!entry || entry.granted !== true || entry.noticeVersion !== currentTermsVersion) {
          throw new Error('REQUIRED_CONSENT_MISSING');
        }
      }

      const ageEligible = isAdultConfirmed === true && Number.isFinite(ageYears) && ageYears >= minAge;
      const state = {
        accountId,
        ageEligible,
        eligibleForRegistration: ageEligible,
        eligibleForEvidenceCapture: ageEligible,
        choices,
      };
      records.set(accountId, state);
      history.set(accountId, [...(history.get(accountId) ?? []), ...choices]);
      return structuredClone(state);
    },

    assertCanCaptureEvidence(accountId) {
      const state = records.get(accountId);
      if (!state || !state.eligibleForEvidenceCapture) {
        throw new Error('AGE_GATE_BLOCKED');
      }
      return true;
    },
  };
}
