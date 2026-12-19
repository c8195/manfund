import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function digestToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest();
}

function deriveStatus(account) {
  if (account.emailVerifiedAt === null) return 'INCOMPLETE_EMAIL_REQUIRED';
  if (account.phoneVerifiedAt === null) return 'INCOMPLETE_PHONE_REQUIRED';
  return 'CONTACTS_VERIFIED';
}

/**
 * Canonicalizes an email address for normalized storage and comparison (MF-001).
 */
export function normalizeEmail(raw) {
  if (typeof raw !== 'string') throw new Error('INVALID_EMAIL');
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || /[\s\r\n\0]/.test(trimmed) || !EMAIL_PATTERN.test(trimmed)) {
    throw new Error('INVALID_EMAIL');
  }
  return trimmed;
}

/**
 * Minimal in-memory reference model for Account -> ExternalIdentity -> Challenge (MF-001).
 * Uses SHA-256 token digests and timing-safe comparison; raw challenge tokens are never stored.
 */
export function createIdentityStore() {
  const accounts = new Map();
  const externalIdentities = new Map();
  const challenges = new Map();

  function requireAccount(accountId) {
    const account = accounts.get(accountId);
    if (!account) throw new Error('ACCOUNT_NOT_FOUND');
    return account;
  }

  function snapshot(account) {
    return {
      accountId: account.id,
      email: account.email,
      emailVerifiedAt: account.emailVerifiedAt,
      phoneVerifiedAt: account.phoneVerifiedAt,
      status: deriveStatus(account),
      externalIdentity: {
        issuer: account.issuer,
        subject: account.subject,
        audience: account.audience,
        subjectExpiresAt: account.subjectExpiresAt,
      },
    };
  }

  function revokePendingChallenges(accountId, now) {
    for (const challenge of challenges.values()) {
      if (challenge.accountId === accountId && challenge.consumedAt === null && challenge.revokedAt === null) {
        challenge.revokedAt = now;
      }
    }
  }

  return {
    registerWithSubject({ issuer, subject, audience, email, subjectExpiresAt, now = Date.now() }) {
      if (!issuer || !subject || !audience || !Number.isFinite(subjectExpiresAt)) {
        throw new Error('INVALID_PROVIDER_BINDING');
      }
      if (subjectExpiresAt <= now) {
        throw new Error('PROVIDER_BINDING_EXPIRED');
      }
      const identityKey = `${issuer}\0${subject}`;
      if (externalIdentities.has(identityKey)) {
        throw new Error('DUPLICATE_EXTERNAL_IDENTITY');
      }
      const normalized = normalizeEmail(email);
      const id = randomUUID();
      const account = {
        id,
        issuer,
        subject,
        audience,
        subjectExpiresAt,
        email: normalized,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
        createdAt: now,
      };
      accounts.set(id, account);
      externalIdentities.set(identityKey, id);
      return snapshot(account);
    },

    issueEmailChallenge({ accountId, ttlMs = 15 * 60 * 1000, now = Date.now() }) {
      const account = requireAccount(accountId);
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('INVALID_TTL');
      revokePendingChallenges(accountId, now);

      const token = randomBytes(24).toString('base64url');
      const challenge = {
        id: randomUUID(),
        accountId,
        email: account.email,
        tokenHash: digestToken(token),
        expiresAt: now + ttlMs,
        consumedAt: null,
        revokedAt: null,
      };
      challenges.set(challenge.id, challenge);
      return { challengeId: challenge.id, token, expiresAt: challenge.expiresAt };
    },

    changeEmail({ accountId, newEmail, now = Date.now() }) {
      const account = requireAccount(accountId);
      account.email = normalizeEmail(newEmail);
      account.emailVerifiedAt = null;
      revokePendingChallenges(accountId, now);
      return snapshot(account);
    },

    consumeEmailChallenge({ accountId, token, now = Date.now() }) {
      const account = requireAccount(accountId);
      const candidateHash = digestToken(token);
      let matched = null;
      for (const challenge of challenges.values()) {
        if (challenge.accountId === accountId && timingSafeEqual(challenge.tokenHash, candidateHash)) {
          matched = challenge;
          break;
        }
      }
      if (!matched) throw new Error('CHALLENGE_NOT_FOUND');
      if (matched.consumedAt !== null) throw new Error('CHALLENGE_ALREADY_USED');
      if (matched.revokedAt !== null || matched.email !== account.email) {
        throw new Error('CHALLENGE_REVOKED_OR_EMAIL_MISMATCH');
      }
      if (!Number.isFinite(now) || !Number.isFinite(matched.expiresAt) || now >= matched.expiresAt) throw new Error('CHALLENGE_EXPIRED');

      matched.consumedAt = now;
      account.emailVerifiedAt = now;
      return snapshot(account);
    },

    verifyPhoneChallenge({ accountId, code, purpose }, otp) {
      const account = requireAccount(accountId);
      const result = otp.verifyChallenge({ accountId, code, purpose });
      if (result.purpose === 'REGISTRATION') account.phoneVerifiedAt = result.verifiedAt;
      return { ...result, status: deriveStatus(account) };
    },

    getAccountState(accountId) {
      return snapshot(requireAccount(accountId));
    },
  };
}
