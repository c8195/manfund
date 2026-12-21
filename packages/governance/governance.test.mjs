import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertWebOnlyPrivilegedSession,
  checkRateLimitBucketKey,
  evaluateCohortBudget,
  generateReceiptCode,
  normalizeReceiptHash,
} from './governance.mjs';

test('AT-MF-055 generates 16-digit whistleblower receipt codes and matches SHA-256 hash only', () => {
  const r = generateReceiptCode();
  assert.match(r.code, /^\d{4}-\d{4}-\d{4}-\d{4}$/);
  assert.match(r.hash, /^[a-f0-9]{64}$/);
  assert.equal(normalizeReceiptHash(r.code), r.hash);
  assert.equal(normalizeReceiptHash(r.code.replaceAll('-', '')), r.hash);
  assert.throws(() => normalizeReceiptHash('1234'), /INVALID_RECEIPT_CODE/);
});

test('AT-MF-123 ignores spoofed x-client: web header without privileged session + fresh MFA', () => {
  const spoof = assertWebOnlyPrivilegedSession({ hasFreshMfa: false, isPrivilegedSession: false, clientHeader: 'web' });
  assert.equal(spoof.allowed, false);
  assert.equal(spoof.reason, 'SPOOFED_WEB_HEADER_DENIED');

  const noPriv = assertWebOnlyPrivilegedSession({ hasFreshMfa: true, isPrivilegedSession: false, clientHeader: 'web' });
  assert.equal(noPriv.allowed, false);

  const ok = assertWebOnlyPrivilegedSession({ hasFreshMfa: true, isPrivilegedSession: true, clientHeader: 'web' });
  assert.equal(ok.allowed, true);
});

test('AT-MF-178 pauses optional media/invitations at high watermark while preserving safety, withdrawals, and recovery', () => {
  const healthy = evaluateCohortBudget({
    current_invitations: 10, max_invitations: 100,
    current_sessions: 5, max_sessions: 50,
    current_storage_bytes: 1000, max_storage_bytes: 100000,
    current_reviewer_backlog: 2, max_reviewer_backlog: 25,
    remaining_budget_inr: 40000, min_budget_reserve_inr: 10000,
  });
  assert.equal(healthy.highWatermarkPaused, false);
  assert.deepEqual(healthy.pausedOperations, []);

  const hit = evaluateCohortBudget({
    current_invitations: 100, max_invitations: 100,
    current_sessions: 5, max_sessions: 50,
    current_storage_bytes: 1000, max_storage_bytes: 100000,
    current_reviewer_backlog: 2, max_reviewer_backlog: 25,
    remaining_budget_inr: 40000, min_budget_reserve_inr: 10000,
  });
  assert.equal(hit.highWatermarkPaused, true);
  assert.deepEqual(hit.pausedOperations, ['OPTIONAL_MEDIA', 'NEW_INVITATIONS']);
  assert.ok(hit.preservedOperations.includes('SAFETY_REPORTS'));
  assert.ok(hit.preservedOperations.includes('WITHDRAWALS'));
  assert.ok(hit.preservedOperations.includes('ACCOUNT_RECOVERY'));
});

test('AT-MF-016 separates account and hashed network rate-limit keys', () => {
  const k = checkRateLimitBucketKey({ bucket: 'otp', accountId: 'acc-1', ip: '127.0.0.1' });
  assert.equal(k.accountKey, 'acct:acc-1');
  assert.match(k.networkKey, /^net:[a-f0-9]{16}$/);
});
