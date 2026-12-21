import { createHash, randomInt } from 'node:crypto';

export function sha256Hex(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * Generates a 16-digit numeric whistleblower receipt code (`XXXX-XXXX-XXXX-XXXX`)
 * inspired by GlobaLeaks (AGPL-3.0, zero code copied). Only its SHA-256 hash is stored.
 */
export function generateReceiptCode() {
  const digits = Array.from({ length: 16 }, () => String(randomInt(0, 10))).join('');
  const formatted = `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}`;
  return { code: formatted, hash: sha256Hex(digits) };
}

export function normalizeReceiptHash(input) {
  const digits = String(input || '').replace(/[^0-9]/g, '');
  if (digits.length !== 16) throw new Error('INVALID_RECEIPT_CODE');
  return sha256Hex(digits);
}

/**
 * Server-side web-only privileged control check (MF-123).
 * Never trusts client-supplied `x-client: web` headers on an ordinary session.
 */
export function assertWebOnlyPrivilegedSession({ hasFreshMfa, isPrivilegedSession, clientHeader }) {
  // Always ignore spoofed client headers when checking privilege!
  if (!isPrivilegedSession || !hasFreshMfa) {
    return {
      allowed: false,
      reason: clientHeader && String(clientHeader).toLowerCase() === 'web'
        ? 'SPOOFED_WEB_HEADER_DENIED'
        : 'PRIVILEGED_SESSION_REQUIRED',
    };
  }
  return { allowed: true, reason: 'OK' };
}

/**
 * Evaluates cohort high-watermark circuit breaker (MF-178).
 * Pauses optional media and new invitations while strictly preserving safety, withdrawals, and recovery.
 */
export function evaluateCohortBudget(state) {
  const paused =
    Number(state.current_invitations) >= Number(state.max_invitations) ||
    Number(state.current_sessions) >= Number(state.max_sessions) ||
    Number(state.current_storage_bytes) >= Number(state.max_storage_bytes) ||
    Number(state.current_reviewer_backlog) >= Number(state.max_reviewer_backlog) ||
    Number(state.remaining_budget_inr) <= Number(state.min_budget_reserve_inr);
  return {
    highWatermarkPaused: paused,
    pausedOperations: paused ? ['OPTIONAL_MEDIA', 'NEW_INVITATIONS'] : [],
    preservedOperations: ['SAFETY_REPORTS', 'WITHDRAWALS', 'ACCOUNT_RECOVERY'],
  };
}

/**
 * Default Cloudflare edge adapter port stub (MF-016) — live Turnstile/WAF remains off locally.
 */
export function checkRateLimitBucketKey({ bucket, accountId, ip }) {
  const acct = accountId ? `acct:${accountId}` : null;
  const net = ip ? `net:${sha256Hex(ip).slice(0, 16)}` : 'net:loopback';
  return { bucket: String(bucket || 'default').slice(0, 80), accountKey: acct, networkKey: net };
}
