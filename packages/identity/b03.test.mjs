import { createMfaGate } from './totp-mfa.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAccessPolicy } from './staff-separation.mjs';
import { createSessionManager } from './sessions.mjs';
import { createCaseManager } from './case-management.mjs';

test('AT-B03 rejects premature, expired and invalid authority', () => {
  const staff = createStaffAccessPolicy();
  staff.registerPrincipal({ id: 'a', role: 'EVIDENCE_OFFICER' });
  staff.grantCaseAccess({ caseId: 'c', officerId: 'a', purpose: 'proof', grantedAt: 10, expiresAt: 20 });
  for (const now of [9, 20, NaN]) {
    assert.throws(() => staff.canViewCaseEvidence({ principalId: 'a', caseId: 'c', now }), /GRANT/);
  }
  const sessions = createSessionManager();
  const { token } = sessions.signIn({ accountId: 'a', deviceId: 'd', now: 10, ttlMs: 10 });
  assert.throws(() => sessions.authorize({ token, now: 20 }), /SESSION_EXPIRED/);
  const cases = createCaseManager();
  cases.createCase({ caseId: 'c', subjectId: 's', traceId: 't' });
  assert.throws(() => cases.assertEvidenceAccess({ caseId: 'c', officerId: null }), /CASE_NOT_OWNED/);
});

async function fixture() {
  const { createSyntheticProof } = await import('./synthetic-proof.mjs');
  let now = 10;
  const mfa = createMfaGate();
  const assertion = (accountId, sessionId, now) => mfa.recordProviderAssertion({
    accountId, sessionId, issuer: 'https://idp.invalid', subject: accountId, audience: 'demo',
    amr: ['totp'], verifiedAt: now, expiresAt: now + 60000, now,
  }).assertionId;
  const sessions = createSessionManager({ mfa });
  const staff = createStaffAccessPolicy();
  const tokens = {};
  for (const id of ['a', 'b', 'founder', 'subject', 'other']) {
    const { token } = sessions.signIn({ accountId: id, deviceId: 'd', now, ttlMs: 1e9 });
    tokens[id] = token;
    if (id === 'a' || id === 'b') {
      staff.registerPrincipal({ id, role: 'EVIDENCE_OFFICER' });
      staff.grantCaseAccess({ caseId: 'c', officerId: id, purpose: 'proof', grantedAt: now, expiresAt: 100 });
      tokens[id] = sessions.elevate({ token, now, assertionId: assertion(id, sessions.authorize({ token, now }).sessionId, now) }).token;
    }
  }
  staff.registerPrincipal({ id: 'founder', role: 'PLATFORM_OWNER' });
  const proof = createSyntheticProof({ sessions, staff, caseId: 'c', subjectId: 'subject', clock: () => now });
  return { proof, sessions, staff, ...tokens, advance: time => { now = time; } };
}

test('AT-B03 failure, status-only founder, independent appeal, revocation and expiry', async () => {
  const { proof, sessions, a, b, subject, other, founder, advance } = await fixture();
  assert.throws(() => proof.review(founder, 'FAILED'), /STAFF_ROLE_DENIED/);
  assert.throws(() => proof.status(other), /FORBIDDEN/);
  proof.review(a, 'FAILED');
  assert.deepEqual(proof.status(founder), { status: 'FAILED' });
  assert.deepEqual(proof.status(subject), { status: 'FAILED', reason: 'SYNTHETIC_MISMATCH', appealUntil: 604800010, route: 'APPEAL' });
  assert.throws(() => proof.appeal(other), /FORBIDDEN/);
  proof.appeal(subject);
  assert.throws(() => proof.appeal(subject), /APPEAL_CLOSED/);
  assert.throws(() => proof.review(a, 'VERIFIED'), /INDEPENDENT/);
  proof.review(b, 'VERIFIED');
  assert.deepEqual(proof.status(founder), { status: 'VERIFIED' });
  assert.throws(() => proof.review(b, 'FAILED'), /FINAL/);
  sessions.revokeDevice({ accountId: 'founder', deviceId: 'd', now: 11 });
  assert.throws(() => proof.status(founder), /DEVICE_REVOKED/);
  advance(100);
  assert.throws(() => proof.review(b, 'FAILED'), /GRANT_EXPIRED/);
});

test('AT-B03 appeal cutoff and revoked officer fail closed', async () => {
  const { proof, sessions, a, b, subject, advance } = await fixture();
  sessions.revokeDevice({ accountId: 'a', deviceId: 'd', now: 10 });
  assert.throws(() => proof.review(a, 'FAILED'), /DEVICE_REVOKED/);
  proof.review(b, 'FAILED');
  advance(604800010);
  assert.throws(() => proof.appeal(subject), /APPEAL_CLOSED/);
});

test('AT-B03 rejects ordinary sessions, unrelated grants and invalid results; upheld appeal is final', async () => {
  const { proof, sessions, staff, a, b, subject, advance } = await fixture();
  const ordinary = sessions.signIn({ accountId: 'a', deviceId: 'second', now: 10 });
  assert.throws(() => proof.review(ordinary.token, 'FAILED'), /FORBIDDEN/);
  assert.throws(() => proof.review(a, 'TIMEOUT'), /INVALID_RESULT/);
  assert.deepEqual(proof.status(subject), { status: 'PENDING' });
  proof.review(a, 'FAILED');
  advance(11);
  proof.appeal(subject);
  staff.grantCaseAccess({ caseId: 'c', officerId: 'b', purpose: 'other', grantedAt: 11, expiresAt: 100 });
  assert.throws(() => proof.review(b, 'FAILED'), /FORBIDDEN/);
  staff.grantCaseAccess({ caseId: 'c', officerId: 'b', purpose: 'proof', grantedAt: 11, expiresAt: 100 });
  proof.review(b, 'FAILED');
  assert.deepEqual(proof.status(subject), { status: 'FAILED', reason: 'SYNTHETIC_MISMATCH' });
  assert.throws(() => proof.appeal(subject), /APPEAL_CLOSED/);
});

const binding = { issuer: 'https://idp.invalid', subject: 'fixture', audience: 'demo', now: 10 };

test('B03 email fails at expiry', async () => {
  const { createIdentityStore } = await import('./email-verification.mjs');
  const store = createIdentityStore();
  const { accountId } = store.registerWithSubject({ ...binding, email: 'a@example.invalid', subjectExpiresAt: 1e9 });
  const { token, expiresAt } = store.issueEmailChallenge({ accountId, now: 10 });
  assert.throws(() => store.consumeEmailChallenge({ accountId, token, now: expiresAt }), /CHALLENGE_EXPIRED/);
});

test('B03 OTP fails at expiry', async () => {
  const { createMobileOtpStore } = await import('./mobile-otp.mjs');
  const store = createMobileOtpStore();
  const args = { accountId: 'a', purpose: 'REGISTRATION' };
  const { code, expiresAt } = store.issueChallenge({ ...args, phone: '+910000000001', now: 10 });
  assert.throws(() => store.verifyChallenge({ ...args, code, now: expiresAt }), /CHALLENGE_EXPIRED/);
});

test('B03 MFA rejects expired and future assertions', async () => {
  const { createMfaGate } = await import('./totp-mfa.mjs');
  const gate = createMfaGate();
  const args = { ...binding, accountId: 'a', sessionId: 's', amr: ['totp'], expiresAt: 20 };
  const { assertionId } = gate.recordProviderAssertion({ ...args, verifiedAt: 10 });
  assert.throws(() => gate.requireElevated({ ...args, assertionId, action: 'review', now: 20 }), /MFA_EXPIRED/);
  assert.throws(() => gate.recordProviderAssertion({ ...args, verifiedAt: 11 }), /MFA_EXPIRED/);
});

test('B03 linking requires both proofs already issued', async () => {
  const { createOidcLinkStore } = await import('./oidc-linking.mjs');
  const sessions = createSessionManager();
  const store = createOidcLinkStore({ sessions, clock: () => 10 });
  const { accountId, displayEmail } = store.createAccount({ displayEmail: 'a@example.invalid', portfolioId: 'p' });
  for (const [primaryProofAt, providerProofAt] of [[10, 11], [11, 10]]) {
    assert.throws(() => store.linkIdentity({ ...binding, accountId, displayEmail,
      token: sessions.signIn({ accountId, deviceId: 'd', now: 10 }).token,
      subjectExpiresAt: 20, primaryProofAt, providerProofAt }), /FRESH_PROOF_REQUIRED/);
  }
});
