import { randomUUID } from 'node:crypto';
import { normalizeEmail } from './email-verification.mjs';

const DEFAULT_MAX_PROOF_AGE_MS = 5 * 60 * 1000;

/**
 * External OIDC identity linking model (MF-002).
 * Enforces unique (issuer, subject) pair, fresh proof of both identities from an
 * authenticated settings session, and never merges accounts by display email alone.
 */
export function createOidcLinkStore({ sessions, clock = Date.now, maxProofAgeMs = DEFAULT_MAX_PROOF_AGE_MS } = {}) {
  const accounts = new Map();
  const byIssuerSubject = new Map();

  function key(issuer, subject) {
    if (![issuer, subject].every(v => typeof v === 'string' && v.trim() && !v.includes('\0'))) throw new Error('INVALID_PROVIDER_BINDING');
    return JSON.stringify([issuer, subject]);
  }

  return {
    createAccount({ displayEmail, portfolioId }) {
      const accountId = randomUUID();
      const account = {
        accountId,
        displayEmail: normalizeEmail(displayEmail),
        portfolioId: String(portfolioId),
        linkedIdentities: [],
      };
      accounts.set(accountId, account);
      return { accountId: account.accountId, displayEmail: account.displayEmail, portfolioId: account.portfolioId };
    },

    linkIdentity({
      accountId,
      token,
      primaryProofAt,
      providerProofAt,
      issuer,
      subject,
      audience,
      displayEmail,
      subjectExpiresAt,
    }) {
      const now = clock();
      const account = accounts.get(accountId);
      let principal;
      try {
        principal = sessions?.authorize({ token, now });
      } catch {
        throw new Error('SETTINGS_SESSION_REQUIRED');
      }
      if (!account || principal?.accountId !== accountId) throw new Error('SETTINGS_SESSION_REQUIRED');
      if (!issuer || !subject || !audience || !Number.isFinite(subjectExpiresAt)) {
        throw new Error('INVALID_PROVIDER_BINDING');
      }
      if (subjectExpiresAt <= now) throw new Error('ASSERTION_EXPIRED');
      if (
        !Number.isFinite(now) || primaryProofAt > now || providerProofAt > now || !Number.isFinite(primaryProofAt) ||
        !Number.isFinite(providerProofAt) ||
        now - primaryProofAt > maxProofAgeMs ||
        now - providerProofAt > maxProofAgeMs
      ) {
        throw new Error('FRESH_PROOF_REQUIRED');
      }

      const idKey = key(issuer, subject);
      const existingOwner = byIssuerSubject.get(idKey);
      if (existingOwner) {
        // Deliberately omit any details about the existing owner
        throw new Error('IDENTITY_ALREADY_LINKED_RECOVERY_REQUIRED');
      }

      const binding = {
        issuer,
        subject,
        audience,
        displayEmail: normalizeEmail(displayEmail),
        subjectExpiresAt,
        linkedAt: now,
      };
      byIssuerSubject.set(idKey, { accountId, audience });
      account.linkedIdentities.push(binding);
      return { accountId, portfolioId: account.portfolioId, issuer, subject, audience };
    },

    resolveByAssertion({ issuer, subject, audience, expiresAt, now = Date.now() }) {
      if (!issuer || !subject || !audience || !Number.isFinite(expiresAt)) {
        throw new Error('INVALID_PROVIDER_BINDING');
      }
      if (expiresAt <= now) throw new Error('ASSERTION_EXPIRED');

      const record = byIssuerSubject.get(key(issuer, subject));
      if (!record) return null;
      if (record.audience !== audience) throw new Error('AUDIENCE_MISMATCH');

      const account = accounts.get(record.accountId);
      return {
        accountId: account.accountId,
        portfolioId: account.portfolioId,
        displayEmail: account.displayEmail,
      };
    },
  };
}
