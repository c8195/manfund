import assert from 'node:assert/strict';
import test from 'node:test';
import { createMfaGate } from './totp-mfa.mjs';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUD = 'manfund-web-synthetic';
const T0 = Date.parse('2026-12-19T04:20:00Z');
const MAX_AGE_MS = 5 * 60 * 1000;

test('AT-MF-004 denies ordinary session, accepts fresh session-bound provider MFA, and closes on cross-session reuse or expiry', () => {
  const gate = createMfaGate({ maxAgeMs: MAX_AGE_MS });

  // Ordinary session without fresh provider MFA assertion is denied on elevated endpoint
  assert.throws(
    () => gate.requireElevated({ accountId: 'staff_1', sessionId: 'sess_1', assertionId: null, action: 'vault.step_up', now: T0 }),
    /MFA_REQUIRED/,
  );

  // Record a fresh provider-issued MFA assertion bound to sess_1 (never stores TOTP seeds locally)
  const assertion = gate.recordProviderAssertion({
    accountId: 'staff_1',
    sessionId: 'sess_1',
    issuer: ISSUER,
    subject: 'oidc-staff-1',
    audience: AUD,
    amr: ['pwd', 'otp'],
    verifiedAt: T0 - 5000,
    expiresAt: T0 + MAX_AGE_MS,
    now: T0,
  });
  assert.equal('totpSeed' in assertion, false);
  assert.equal('secret' in assertion, false);

  // Elevated endpoint succeeds for the exact bound session while fresh
  const allowed = gate.requireElevated({
    accountId: 'staff_1',
    sessionId: 'sess_1',
    assertionId: assertion.assertionId,
    action: 'vault.step_up',
    now: T0 + 10_000,
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.sessionId, 'sess_1');

  // Reusing that assertion on a DIFFERENT session (sess_2) MUST fail closed
  assert.throws(
    () => gate.requireElevated({ accountId: 'staff_1', sessionId: 'sess_2', assertionId: assertion.assertionId, action: 'vault.step_up', now: T0 + 11_000 }),
    /MFA_SESSION_MISMATCH/,
  );

  // Reusing that assertion on a DIFFERENT account fails closed
  assert.throws(
    () => gate.requireElevated({ accountId: 'staff_2', sessionId: 'sess_1', assertionId: assertion.assertionId, action: 'vault.step_up', now: T0 + 11_000 }),
    /MFA_SESSION_MISMATCH/,
  );

  // Stale / expired assertion closes the elevated endpoint
  assert.throws(
    () => gate.requireElevated({ accountId: 'staff_1', sessionId: 'sess_1', assertionId: assertion.assertionId, action: 'vault.step_up', now: T0 + MAX_AGE_MS + 1 }),
    /MFA_EXPIRED/,
  );

  // Assertion without MFA factor (only password) is rejected at issuance
  assert.throws(
    () =>
      gate.recordProviderAssertion({
        accountId: 'staff_1',
        sessionId: 'sess_1',
        issuer: ISSUER,
        subject: 'oidc-staff-1',
        audience: AUD,
        amr: ['pwd'],
        verifiedAt: T0,
        expiresAt: T0 + MAX_AGE_MS,
        now: T0,
      }),
    /MFA_FACTOR_MISSING/,
  );

  // Revocation (e.g., sign-out or recovery) immediately invalidates assertion
  const fresh2 = gate.recordProviderAssertion({
    accountId: 'staff_1',
    sessionId: 'sess_3',
    issuer: ISSUER,
    subject: 'oidc-staff-1',
    audience: AUD,
    amr: ['pwd', 'otp'],
    verifiedAt: T0,
    expiresAt: T0 + MAX_AGE_MS,
    now: T0,
  });
  gate.revokeSession('sess_3', T0 + 1000);
  assert.throws(
    () => gate.requireElevated({ accountId: 'staff_1', sessionId: 'sess_3', assertionId: fresh2.assertionId, action: 'privilege.change', now: T0 + 2000 }),
    /MFA_REVOKED/,
  );
});
