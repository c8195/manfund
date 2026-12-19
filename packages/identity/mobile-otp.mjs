import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

const VALID_PURPOSES = new Set(['REGISTRATION', 'STEP_UP']);

function digestCode(accountId, purpose, code) {
  return createHash('sha256').update(`${accountId}\0${purpose}\0${String(code)}`, 'utf8').digest();
}

function digestPhone(phone) {
  return createHash('sha256').update(String(phone).trim(), 'utf8').digest('hex');
}

/**
 * Simulated mobile OTP verification model (MF-003).
 * Never discloses raw phone numbers in errors or verification results; stores only digests.
 */
export function createMobileOtpStore({ maxAttempts = 3, ttlMs = 5 * 60 * 1000 } = {}) {
  const challenges = new Map();

  function activeFor(accountId, purpose) {
    return [...challenges.values()].filter(c => c.accountId === accountId && c.purpose === purpose);
  }

  return {
    issueChallenge({ accountId, phone, purpose, now = Date.now() }) {
      if (!accountId) throw new Error('INVALID_ACCOUNT');
      if (!VALID_PURPOSES.has(purpose)) throw new Error('INVALID_PURPOSE');
      if (typeof phone !== 'string' || !/^\+[1-9]\d{6,14}$/.test(phone.trim())) {
        throw new Error('INVALID_PHONE');
      }

      // Resend revokes prior unconsumed challenges for the same (accountId, purpose)
      for (const prev of activeFor(accountId, purpose)) {
        if (prev.consumedAt === null && prev.revokedAt === null) {
          prev.revokedAt = now;
        }
      }

      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const challenge = {
        id: randomUUID(),
        accountId,
        phoneHash: digestPhone(phone),
        purpose,
        codeHash: digestCode(accountId, purpose, code),
        attempts: 0,
        expiresAt: now + ttlMs,
        consumedAt: null,
        revokedAt: null,
      };
      challenges.set(challenge.id, challenge);
      return { challengeId: challenge.id, purpose, code, expiresAt: challenge.expiresAt };
    },

    verifyChallenge({ accountId, code, purpose, now = Date.now() }) {
      if (!VALID_PURPOSES.has(purpose)) throw new Error('INVALID_PURPOSE');
      const allForAccount = [...challenges.values()].filter(c => c.accountId === accountId);
      if (allForAccount.length === 0) throw new Error('CHALLENGE_NOT_FOUND');

      // Check exact code match within this account first (distinguishing purpose mismatch, revoked, reused)
      let matched = null;
      for (const c of allForAccount) {
        const candidateSamePurpose = digestCode(accountId, purpose, code);
        if (timingSafeEqual(c.codeHash, candidateSamePurpose)) {
          matched = c;
          break;
        }
        const candidateOtherPurpose = digestCode(accountId, c.purpose, code);
        if (c.purpose !== purpose && timingSafeEqual(c.codeHash, candidateOtherPurpose)) {
          throw new Error('CHALLENGE_PURPOSE_MISMATCH');
        }
      }

      if (matched) {
        if (matched.attempts >= maxAttempts) throw new Error('RETRY_CAP_EXCEEDED');
        if (matched.consumedAt !== null) throw new Error('CHALLENGE_ALREADY_USED');
        if (matched.revokedAt !== null) throw new Error('CHALLENGE_REVOKED');
        if (!Number.isFinite(now) || !Number.isFinite(matched.expiresAt) || now >= matched.expiresAt) throw new Error('CHALLENGE_EXPIRED');

        matched.consumedAt = now;
        return { verified: true, challengeId: matched.id, purpose: matched.purpose, verifiedAt: now };
      }

      // Wrong code: increment attempts on latest active challenge for (accountId, purpose)
      const active = activeFor(accountId, purpose)
        .filter(c => c.consumedAt === null && c.revokedAt === null)
        .sort((a, b) => b.expiresAt - a.expiresAt)[0];
      if (!active) throw new Error('CHALLENGE_NOT_FOUND');
      if (!Number.isFinite(now) || !Number.isFinite(active.expiresAt) || now >= active.expiresAt) throw new Error('CHALLENGE_EXPIRED');
      if (active.attempts >= maxAttempts) throw new Error('RETRY_CAP_EXCEEDED');

      active.attempts += 1;
      if (active.attempts >= maxAttempts) {
        throw new Error('RETRY_CAP_EXCEEDED');
      }
      throw new Error('INVALID_CODE');
    },
  };
}
