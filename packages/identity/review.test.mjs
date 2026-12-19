import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionManager } from './sessions.mjs';
import { createAccountStatusPolicy } from './account-status.mjs';
import { createDraftResumeStore } from './draft-resume.mjs';
import { createSecurityEventLog } from './security-events.mjs';
import { createConsentGate } from './age-consent.mjs';
import { createStaffAccessPolicy } from './staff-separation.mjs';
import { createCaseManager } from './case-management.mjs';

test('MF-006 same-device rotation, revoked draft write and independent device', () => {
  const sessions = createSessionManager();
  const login = deviceId => sessions.signIn({ accountId: 'a', deviceId }).token;
  const first = login('one');
  const token = login('one');
  const other = login('two');
  assert.throws(() => sessions.authorize({ token: first }), /ROTATED/);
  const store = createDraftResumeStore({ sessions, allowedReturnPaths: ['/draft'] });
  const draft = { returnPath: '/draft', token, step: 'first' };
  const { draftId } = store.saveDraft(draft);
  sessions.revokeDevice({ accountId: 'a', deviceId: 'one' });
  assert.throws(() => store.saveDraft({ ...draft, draftId }), /DEVICE_REVOKED/);
  assert.equal(store.saveDraft({ ...draft, draftId, token: other }).revision, 2);
});

test('MF-004 no unproved elevation', () => {
  const sessions = createSessionManager();
  const { token } = sessions.signIn({ accountId: 'a', deviceId: 'd' });
  assert.throws(() => sessions.elevate({ token }), /MFA_REQUIRED/);
  assert.equal(sessions.authorize({ token }).elevated, false);
});

test('MF-014 suspension invalidates active sessions even after reinstatement', () => {
  const sessions = createSessionManager();
  const policy = createAccountStatusPolicy({ sessions });
  const accountId = 'a';
  policy.registerPublisher({ accountId });
  const args = { accountId, deviceId: 'd' };
  const { token } = sessions.signIn(args);
  policy.suspend({ accountId, appealCaseId: 'case' });
  assert.throws(() => sessions.authorize({ token }), /REVOKED|INACTIVE/);
  assert.throws(() => sessions.signIn(args), /INACTIVE/);
  assert.throws(() => sessions.recoverAccount(args), /INACTIVE/);
  assert.throws(() => policy.registerPublisher({ accountId }), /EXISTS/);
  policy.reinstate({ accountId, reviewerId: 'reviewer', decisionId: '1' });
  assert.throws(() => sessions.authorize({ token }), /REVOKED/);
  assert.ok(sessions.signIn(args).token);
});

test('MF-009 never echo untrusted private text or mutable event references', () => {
  const log = createSecurityEventLog();
  const entry = log.record({ accountId: 'a', type: 'login.succeeded', summary: '203.0.113.1',
    metadata: { deviceLabel: '203.0.113.1', issuer: 'private', reason: 'private' } });
  entry.type = 'private';
  const page = log.listForAccount({ requesterId: 'a', targetAccountId: 'a' });
  assert.doesNotMatch(JSON.stringify(page), /203[.]0|private/);
});

test('MF-010 consent revisions are immutable and ambiguous choices denied', () => {
  const gate = createConsentGate();
  const consents = ['terms_of_service', 'privacy_notice', 'marketing'].map(purpose =>
    ({ purpose, noticeVersion: '2026-12-v1', granted: true }));
  const args = { accountId: 'a', consents, ageYears: 17, isAdultConfirmed: true };
  gate.recordEligibilityAndConsent(args).eligibleForEvidenceCapture = true;
  assert.throws(() => gate.assertCanCaptureEvidence('a'), /AGE_GATE_BLOCKED/);
  consents[2].granted = false;
  gate.recordEligibilityAndConsent({ ...args, ageYears: 19 });
  assert.deepEqual(gate.history('a').filter(e => e.purpose === 'marketing').map(e => e.granted), [true, false]);
  assert.throws(() => gate.recordEligibilityAndConsent({ ...args, consents: [...consents, consents[2]] }), /INVALID_CONSENT/);
});

test('MF-034/163 high sensitivity, conflict, timed access and closure', async () => {
  let now = 10;
  const staff = createStaffAccessPolicy();
  const cases = createCaseManager({ staff, clock: () => now });
  const caseId = 'c';
  cases.createCase({ caseId, sensitivity: 'HIGH', subjectId: 'self', traceId: 'trace' });
  const grant = (officerId, purpose) => {
    staff.registerPrincipal({ id: officerId, role: 'EVIDENCE_OFFICER' });
    staff.grantCaseAccess({ caseId, officerId, purpose, grantedAt: 10, expiresAt: 20 });
  };
  grant('self', 'high_review');
  grant('low', 'review');
  grant('a', 'high_review');
  await assert.rejects(cases.claimCase({ caseId, officerId: 'self' }), /CONFLICT/);
  await assert.rejects(cases.claimCase({ caseId, officerId: 'low' }), /PURPOSE/);
  const assigned = { caseId, officerId: 'a' };
  await cases.claimCase(assigned);
  assert.ok(cases.assertEvidenceAccess(assigned));
  now = 20;
  assert.throws(() => cases.assertEvidenceAccess({ ...assigned, now: 11 }), /EXPIRED/);
  grant('b', 'high_review');
  staff.grantCaseAccess({ caseId, officerId: 'b', purpose: 'high_review', grantedAt: 20, expiresAt: 30 });
  cases.reassignCase({ caseId, fromOfficerId: 'a', toOfficerId: 'b', reason: 'expiry' });
  cases.recordEvent({ caseId, officerId: 'b', type: 'CLOSED' });
  assert.throws(() => cases.assertEvidenceAccess({ caseId, officerId: 'b' }), /CLOSED/);
});

test('MF-002/018 linking checks the real settings session and routes concurrent conflicts to recovery', async () => {
  const { createOidcLinkStore } = await import('./oidc-linking.mjs');
  const sessions = createSessionManager();
  const store = createOidcLinkStore({ sessions, clock: () => 10 });
  const displayEmail = 'test@example.invalid';
  const make = portfolioId => {
    const { accountId } = store.createAccount({ displayEmail, portfolioId });
    return { accountId, token: sessions.signIn({ accountId, deviceId: 'd', now: 10 }).token };
  };
  const a = make('one');
  const b = make('two');
  const args = { sessionAuthenticated: true, issuer: 'https://idp.invalid', subject: 'fixture',
    displayEmail, primaryProofAt: 10, providerProofAt: 10, audience: 'demo', subjectExpiresAt: 20, now: 10 };
  assert.throws(() => store.linkIdentity({ ...args, accountId: a.accountId, token: b.token }), /SETTINGS_SESSION_REQUIRED/);
  const results = await Promise.allSettled([a, b].map(async user => store.linkIdentity({ ...args, ...user })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.message, 'IDENTITY_ALREADY_LINKED_RECOVERY_REQUIRED');
  sessions.revokeDevice({ accountId: a.accountId, deviceId: 'd', now: 10 });
  assert.throws(() => store.linkIdentity({ ...args, ...a, subject: 'another' }), /SETTINGS_SESSION_REQUIRED/);
});

test('MF-034 reassignment withdraws the former evidence grant', async () => {
  const staff = createStaffAccessPolicy();
  const cases = createCaseManager({ staff, clock: () => 10 });
  const caseId = 'review';
  cases.createCase({ caseId, subjectId: 's', traceId: 't' });
  for (const officerId of ['a', 'b']) {
    staff.registerPrincipal({ id: officerId, role: 'EVIDENCE_OFFICER' });
    staff.grantCaseAccess({ caseId, officerId, grantedAt: 10, expiresAt: 20, purpose: 'review' });
  }
  await cases.claimCase({ caseId, officerId: 'a' });
  cases.reassignCase({ caseId, fromOfficerId: 'a', toOfficerId: 'b', reason: 'conflict' });
  assert.throws(() => staff.canViewCaseEvidence({ principalId: 'a', caseId, now: 10 }), /CASE_NOT_ASSIGNED/);
});
