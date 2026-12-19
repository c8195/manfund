import assert from 'node:assert/strict';
import test from 'node:test';
import { createMobileOtpStore } from './mobile-otp.mjs';

const T0 = Date.parse('2026-12-19T04:20:00Z');
const SYNTHETIC_PHONE_A = '+910000000001';
const SYNTHETIC_PHONE_B = '+910000000002';

test('AT-MF-003 verifies simulated OTP once on A and denies reuse on B, after resend, and past retry cap without disclosing phone', () => {
  const store = createMobileOtpStore({ maxAttempts: 3, ttlMs: 5 * 60 * 1000 });

  // Registration challenge for account A
  const reg1 = store.issueChallenge({
    accountId: 'acc_A',
    phone: SYNTHETIC_PHONE_A,
    purpose: 'REGISTRATION',
    now: T0,
  });

  // Reuse code on account B -> fails without disclosing phone number
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_B', code: reg1.code, purpose: 'REGISTRATION', now: T0 + 1000 }),
    err => /CHALLENGE_NOT_FOUND/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A) && !err.message.includes('0000000001'),
  );

  // Resend invalidates previous registration code
  const reg2 = store.issueChallenge({
    accountId: 'acc_A',
    phone: SYNTHETIC_PHONE_A,
    purpose: 'REGISTRATION',
    now: T0 + 2000,
  });
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_A', code: reg1.code, purpose: 'REGISTRATION', now: T0 + 3000 }),
    err => /CHALLENGE_REVOKED/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A),
  );

  // Wrong purpose (STEP_UP vs REGISTRATION) fails closed
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_A', code: reg2.code, purpose: 'STEP_UP', now: T0 + 3500 }),
    err => /CHALLENGE_PURPOSE_MISMATCH/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A),
  );

  // Happy path: valid registration code verifies account A once
  const verified = store.verifyChallenge({ accountId: 'acc_A', code: reg2.code, purpose: 'REGISTRATION', now: T0 + 4000 });
  assert.equal(verified.verified, true);
  assert.equal(verified.purpose, 'REGISTRATION');
  assert.ok(!JSON.stringify(verified).includes(SYNTHETIC_PHONE_A));

  // Replay consumed code fails closed
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_A', code: reg2.code, purpose: 'REGISTRATION', now: T0 + 5000 }),
    err => /CHALLENGE_ALREADY_USED/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A),
  );

  // Retry cap enforced on separate STEP_UP challenge (3 wrong attempts -> locked, even with correct code)
  const stepUp = store.issueChallenge({
    accountId: 'acc_A',
    phone: SYNTHETIC_PHONE_A,
    purpose: 'STEP_UP',
    now: T0 + 10_000,
  });
  const wrongCode = stepUp.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 3; i += 1) {
    assert.throws(
      () => store.verifyChallenge({ accountId: 'acc_A', code: wrongCode, purpose: 'STEP_UP', now: T0 + 11_000 + i }),
      err => /INVALID_CODE|RETRY_CAP_EXCEEDED/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A),
    );
  }
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_A', code: stepUp.code, purpose: 'STEP_UP', now: T0 + 12_000 }),
    err => /RETRY_CAP_EXCEEDED/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_A),
  );

  // Expired challenge fails closed
  const expiring = store.issueChallenge({
    accountId: 'acc_B',
    phone: SYNTHETIC_PHONE_B,
    purpose: 'REGISTRATION',
    now: T0,
  });
  assert.throws(
    () => store.verifyChallenge({ accountId: 'acc_B', code: expiring.code, purpose: 'REGISTRATION', now: T0 + 5 * 60 * 1000 + 1 }),
    err => /CHALLENGE_EXPIRED/.test(err.message) && !err.message.includes(SYNTHETIC_PHONE_B),
  );
});
