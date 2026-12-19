import { randomUUID } from 'node:crypto';
import { normalizeEmail } from './email-verification.mjs';

const DEFAULT_MAX_PROOF_AGE_MS = 5 * 60 * 1000;

/**
 * External OIDC identity linking model (MF-002).
 * Enforces unique (issuer, subject) pair, fresh proof of both identities from an
 * authenticated settings session, and never merges accounts by display email alone.
 */
export function createOidcLinkStore({ maxProofAgeMs = DEFAULT_MAX_PROOF_AGE_MS } = {}) {
  const accounts = new Map();
  const byIssuerSubject = new Map();

  function key(issuer, subject) {
    return `${issuer}\0${subject}`;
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
      sessionAuthenticated,
      primaryProofAt,
      providerProofAt,
      issuer,
      subject,
      audience,
      displayEmail,
      subjectExpiresAt,
      now = Date.now(),
    }) {
      const account = accounts.get(accountId);
      if (!account) throw new Error('ACCOUNT_NOT_FOUND');
      if (!sessionAuthenticated) throw new Error('SETTINGS_SESSION_REQUIRED');
      if (!issuer || !subject || !audience || !Number.isFinite(subjectExpiresAt)) {
        throw new Error('INVALID_PROVIDER_BINDING');
      }
      if (subjectExpiresAt <= now) throw new Error('ASSERTION_EXPIRED');
      if (
        !Number.isFinite(primaryProofAt) ||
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
        throw new Error('IDENTITY_ALREADY_LINKED');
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
