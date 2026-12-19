import { randomUUID } from 'node:crypto';

const MFA_FACTORS = new Set(['otp', 'totp', 'hwk', 'mfa']);

/**
 * Provider-issued session-bound MFA assertion gate (MF-004).
 * Authenticator seeds stay strictly inside the identity provider — never stored locally.
 */
export function createMfaGate({ maxAgeMs = 5 * 60 * 1000 } = {}) {
  const assertions = new Map();
  const revokedSessions = new Set();

  return {
    recordProviderAssertion({ accountId, sessionId, issuer, subject, audience, amr, verifiedAt, expiresAt, now = Date.now() }) {
      if (!accountId || !sessionId || !issuer || !subject || !audience) {
        throw new Error('INVALID_PROVIDER_BINDING');
      }
      if (!Array.isArray(amr) || !amr.some(factor => MFA_FACTORS.has(String(factor).toLowerCase()))) {
        throw new Error('MFA_FACTOR_MISSING');
      }
      if (!Number.isFinite(now) || verifiedAt > now || !Number.isFinite(verifiedAt) || !Number.isFinite(expiresAt) || expiresAt <= now || now - verifiedAt > maxAgeMs) {
        throw new Error('MFA_EXPIRED');
      }
      if (revokedSessions.has(sessionId)) {
        throw new Error('MFA_REVOKED');
      }

      const assertionId = randomUUID();
      const record = {
        assertionId,
        accountId,
        sessionId,
        issuer,
        subject,
        audience,
        amr: [...amr],
        verifiedAt,
        expiresAt,
        revokedAt: null,
      };
      assertions.set(assertionId, record);
      return {
        assertionId: record.assertionId,
        sessionId: record.sessionId,
        expiresAt: record.expiresAt,
      };
    },

    revokeSession(sessionId, now = Date.now()) {
      revokedSessions.add(sessionId);
      for (const record of assertions.values()) {
        if (record.sessionId === sessionId && record.revokedAt === null) {
          record.revokedAt = now;
        }
      }
    },

    requireElevated({ accountId, sessionId, assertionId, action, now = Date.now() }) {
      if (!action) throw new Error('ACTION_REQUIRED');
      if (!assertionId) throw new Error('MFA_REQUIRED');

      const record = assertions.get(assertionId);
      if (!record) throw new Error('MFA_REQUIRED');
      if (record.accountId !== accountId || record.sessionId !== sessionId) {
        throw new Error('MFA_SESSION_MISMATCH');
      }
      if (record.revokedAt !== null || revokedSessions.has(sessionId)) {
        throw new Error('MFA_REVOKED');
      }
      if (!Number.isFinite(now) || now < record.verifiedAt || now >= record.expiresAt || now - record.verifiedAt > maxAgeMs) {
        throw new Error('MFA_EXPIRED');
      }

      return { ok: true, accountId, sessionId, action, assertionId };
    },
  };
}
