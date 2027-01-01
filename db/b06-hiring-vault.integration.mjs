import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('AT-B06-PG applications, consent separation, interviews, inquiries, notifications, Studio Vault & step-up MFA', async t => {
  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const runAdminSql = async sqlText => {
    await app.close();
    db.stop();
    try {
      return db.sql(sqlText);
    } finally {
      db.start();
      app = await startApi({ port: 0, authPool: db.authPool });
    }
  };

  const call = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    assert.match(res.headers.get('x-correlation-id') || '', /^[A-Za-z0-9._-]{1,64}$/, 'Missing x-correlation-id');
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setupAccount = async (subject, email, stageName) => {
    const reg = await call('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject,
      email,
    }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000042', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', {
      isAdultConfirmed: true,
      ageYears: 28,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    const handleSlug = subject.replace(/[^a-z0-9]/g, '').slice(0, 14);
    await call('profile/handles/reserve', { handle: handleSlug }, tok, 201);
    await call('profile/create', { stageName, bio: `Synthetic bio for ${stageName}` }, tok, 201);
    return { id: reg.account.accountId, tok, email };
  };

  const owner = await setupAccount('b06-owner-1', 'owner.b06@example.invalid', 'Producer Anika');
  const candidate = await setupAccount('b06-cand-2', 'cand.b06@example.invalid', 'DP Arjun');
  const advisor = await setupAccount('b06-adv-3', 'adv.b06@example.invalid', 'Line Producer Rao');
  const reviewer = await setupAccount('b06-rev-4', 'rev.b06@example.invalid', 'Reviewer Meera');

  // OpenAPI contract served cleanly
  const spec = await call('hiring/openapi.json', null, null, 200);
  assert.ok(spec.paths['/api/v1/hiring/applications/submit']);
  assert.ok(spec.paths['/api/v1/hiring/vault/create']);

  // Unauthenticated access denied
  await call('hiring/applications', null, null, 401);
  await call('hiring/vault', null, null, 401);

  // Create verified project + published role call (and one unverified project)
  const verifiedProject = await call('opportunities/projects', {
    title: 'Monsoon Echoes',
    format: 'film',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
    summary: 'Feature thriller without premature Vault.',
  }, owner.tok, 201);
  const unverifiedProject = await call('opportunities/projects', {
    title: 'Draft Short',
    format: 'short',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
  }, owner.tok, 201);
  // Provision independent reviewer with opportunities capability + MFA and approve verifiedProject via real b05_admin
  await runAdminSql(`
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
    VALUES ('${reviewer.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
    FROM mf_identity.session WHERE account_id = '${reviewer.id}' AND revoked_at IS NULL LIMIT 1;
  `);
  await call('opportunities/admin/review', {
    action: 'APPROVE_PROJECT',
    projectId: verifiedProject.id,
    expectedVersion: verifiedProject.version,
    evidenceRef: 'syn-ev-b06',
  }, reviewer.tok, 200);
  const opp = await call('opportunities/create', {
    projectId: verifiedProject.id,
    craftId: 'cinematographer',
    title: 'Lead Cinematographer',
    duties: 'Night exterior unit.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 3000,
    amountMax: 4500,
    payBasis: 'DAY',
  }, owner.tok, 201);
  await call('opportunities/transition', {
    opportunityId: opp.id,
    nextStatus: 'REVIEW',
    expectedVersion: 1,
  }, owner.tok, 200);
  await call('opportunities/transition', {
    opportunityId: opp.id,
    nextStatus: 'PUBLISHED',
    expectedVersion: 2,
  }, owner.tok, 200);

  // MF-083: Self-application denied; candidate submits provisional pending-review application
  await call('hiring/applications/submit', {
    opportunityId: opp.id,
    coverNote: 'Owner trying to apply.',
    qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW',
  }, owner.tok, 403);

  const payload = { opportunityId: opp.id, qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW' };
  const unverified = await call('hiring/applications/submit', payload, candidate.tok, 403);
  assert.equal(unverified.error, 'APPLICATION_IDENTITY_REQUIRED');
  await runAdminSql(`INSERT INTO mf_profile.badge(id,account_id,tier,issuer,scope,expires_at,disclosure,verification_source) VALUES(gen_random_uuid(),'${candidate.id}','PERSONAL_IDENTITY','synthetic-review','identity',now()+interval '1 hour','Synthetic test','synthetic-case');`);
  for (const qualifyingBasis of ['PROVISIONAL_PENDING_REVIEW','CLEARED_PORTFOLIO','ASSESSMENT_PASS']) {
    const denied = await call('hiring/applications/submit', {...payload, qualifyingBasis}, candidate.tok, 403);
    assert.equal(denied.error, 'APPLICATION_EVIDENCE_REQUIRED');
  }
  const task = await call('opportunities/assessments/tasks', {
    opportunityId: opp.id, craftId: 'cinematographer', title: 'Lighting study', durationMinutes: 15,
  }, owner.tok, 201);
  await call('opportunities/assessments/attempt', {
    taskId: task.id, submissionSummary: 'Synthetic lighting study for expert review',
  }, candidate.tok, 201);

  const detail = await call('opportunities/detail?id='+opp.id, null, candidate.tok, 200);
  assert.equal(detail.opportunity.assessmentTasks[0].submitted, true);
  const unrelated = await call('opportunities/detail?id='+opp.id, null, advisor.tok, 200);
  assert.equal(unrelated.opportunity.assessmentTasks[0].submitted, false);
  const submitted = await call('hiring/applications/submit', {
    opportunityId: opp.id,
    coverNote: 'Available for night unit.',
    qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW',
    contactConsentEmail: false,
    contactConsentPhone: false,
  }, candidate.tok, 201);
  assert.equal(submitted.status, 'SUBMITTED');
  assert.equal(submitted.qualifyingBasis, 'PROVISIONAL_PENDING_REVIEW');
  assert.equal(submitted.internalNotes, undefined);

  await call('hiring/interviews/schedule', {
    applicationId: submitted.id, roundNumber: 1, title: 'Before shortlist',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
  }, owner.tok, 409);
  await call('hiring/applications/decide', {
    applicationId: submitted.id, nextStatus: 'SHORTLISTED', expectedVersion: 1,
  }, advisor.tok, 404);

  // Defense in depth: the applicant's restricted database role cannot act as the owner.
  const dbActor = await db.authPool.connect();
  try {
    await dbActor.query('BEGIN');
    await dbActor.query("SELECT set_config('manfund.account_id',$1,true)", [candidate.id]);
    await assert.rejects(dbActor.query(
      "UPDATE mf_hiring.application SET status='SHORTLISTED',human_actor_id=owner_id,version=version+1 WHERE id=$1",
      [submitted.id]), { code: '42501' });
  } finally {
    await dbActor.query('ROLLBACK');
    dbActor.release();
  }
  // Duplicate active application rejected (409 uq_active_application)
  await call('hiring/applications/submit', {
    opportunityId: opp.id,
    coverNote: 'Duplicate.',
    qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW',
  }, candidate.tok, 409);

  // Cross-RLS projection: owner sees application + stage name, NO applicantEmail before consent
  const ownerList1 = await call('hiring/applications', null, owner.tok, 200);
  assert.equal(ownerList1.applications.length, 1);
  assert.equal(ownerList1.applications[0].qualifyingBasis, 'PROVISIONAL_PENDING_REVIEW');
  assert.equal(ownerList1.applications[0].applicantStageName, 'DP Arjun');
  assert.equal(ownerList1.applications[0].applicantEmail, undefined);
  assert.equal(ownerList1.applications[0].isOwner, true);

  // Advisor (unrelated third party) sees 0 applications
  const advisorList = await call('hiring/applications', null, advisor.tok, 200);
  assert.equal(advisorList.applications.length, 0);

  // MF-096: Applicant explicitly grants email consent -> owner sees email -> applicant revokes -> hidden again
  await call('hiring/applications/consent', {
    applicationId: submitted.id,
    contactConsentEmail: true,
    contactConsentPhone: false,
  }, candidate.tok, 200);
  const ownerList2 = await call('hiring/applications', null, owner.tok, 200);
  assert.equal(ownerList2.applications[0].applicantEmail, candidate.email);

  await call('hiring/applications/consent', {
    applicationId: submitted.id,
    contactConsentEmail: false,
    contactConsentPhone: false,
  }, candidate.tok, 200);
  const ownerList3 = await call('hiring/applications', null, owner.tok, 200);
  assert.equal(ownerList3.applications[0].applicantEmail, undefined);

  // MF-084 / MF-086 / MF-098: Owner decisions require expectedVersion, block automatedOnly, hide internalNotes from applicant
  await call('hiring/applications/decide', {
    applicationId: submitted.id,
    nextStatus: 'SHORTLISTED',
    expectedVersion: 99,
  }, owner.tok, 409);
  await call('hiring/applications/decide', {
    applicationId: submitted.id,
    nextStatus: 'SHORTLISTED',
    expectedVersion: ownerList3.applications[0].version,
    automatedOnly: true,
  }, owner.tok, 403);
  await call('hiring/applications/decide', {
    applicationId: submitted.id,
    nextStatus: 'SHORTLISTED',
    expectedVersion: ownerList3.applications[0].version,
  }, candidate.tok, 403);

  const shortlisted = await call('hiring/applications/decide', {
    applicationId: submitted.id,
    nextStatus: 'SHORTLISTED',
    expectedVersion: ownerList3.applications[0].version,
    respectfulMessage: 'Strong reel, moving to interview.',
    internalNotes: 'CONFIDENTIAL_RATE_NOTE',
    advisorySuggestion: 'Suggest lighting check',
  }, owner.tok, 200);
  assert.equal(shortlisted.status, 'SHORTLISTED');
  assert.equal(shortlisted.internalNotes, 'CONFIDENTIAL_RATE_NOTE');

  // Applicant view MUST strip internalNotes and advisorySuggestion
  const candView = await call('hiring/applications', null, candidate.tok, 200);
  assert.equal(candView.applications.length, 1);
  assert.equal(candView.applications[0].qualifyingBasis, 'PROVISIONAL_PENDING_REVIEW');
  assert.equal(candView.applications[0].status, 'SHORTLISTED');
  assert.deepEqual((await call('hiring/applications', null, advisor.tok, 200)).applications, []);
  assert.equal(candView.applications[0].opportunityTitle, 'Lead Cinematographer');
  assert.equal(candView.applications[0].projectTitle, 'Monsoon Echoes');
  assert.equal(candView.applications[0].internalNotes, undefined);
  assert.equal(candView.applications[0].advisorySuggestion, undefined);

  // MF-087 / MF-088: Sequential rounds & approved HTTPS meeting URL only
  await call('hiring/interviews/schedule', {
    applicationId: submitted.id,
    roundNumber: 2,
    title: 'Skip ahead',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
  }, owner.tok, 409);
  await call('hiring/interviews/schedule', {
    applicationId: submitted.id,
    roundNumber: 1,
    title: 'Insecure link',
    meetingUrl: 'http://meet.google.com/abc-defg-hij',
  }, owner.tok, 400);
  await call('hiring/interviews/schedule', {
    applicationId: submitted.id,
    roundNumber: 1,
    title: 'Evil host',
    meetingUrl: 'https://evil.example/room',
  }, owner.tok, 400);

  await call('hiring/interviews/schedule', {
    applicationId: submitted.id, roundNumber: 1, title: 'Past',
    scheduledAt: '2000-01-01T12:00:00.000Z',
  }, owner.tok, 400);
  const interviewTime = new Date(Date.now() + 86400_000).toISOString();
  const round1 = await call('hiring/interviews/schedule', {
    applicationId: submitted.id,
    roundNumber: 1,
    title: 'Director Chemistry Call',
    scheduledAt: interviewTime,
    durationMinutes: 30,
    planVersion: 99, // Must be ignored — server owns initial planVersion = 1.
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
  }, owner.tok, 201);
  assert.equal(round1.status, 'SCHEDULED');
  assert.equal(round1.planVersion, 1);
  assert.equal(round1.durationMinutes, 30);
  const revisions = await call(`hiring/interviews/revisions?roundId=${round1.id}`, null, owner.tok, 200);
  assert.equal(revisions.revisions.length, 1);
  assert.equal(revisions.revisions[0].version, round1.planVersion);
  const exactConflict = await call('hiring/interviews/schedule', {
    applicationId: submitted.id, roundNumber: 2, title: 'Conflicting slot',
    scheduledAt: interviewTime,
    meetingUrl: 'https://meet.google.com/conflict-slot',
  }, owner.tok, 409);
  assert.equal(exactConflict.error, 'INTERVIEW_SLOT_CONFLICT');
  // Overlapping 15-minute offset inside the 30-minute round MUST fail (23P01 -> INTERVIEW_SLOT_CONFLICT)!
  const overlapTime = new Date(new Date(interviewTime).getTime() + 15 * 60_000).toISOString();
  const overlapErr = await call('hiring/interviews/schedule', {
    applicationId: submitted.id, roundNumber: 2, title: 'Overlapping slot',
    scheduledAt: overlapTime,
    durationMinutes: 30,
    meetingUrl: 'https://meet.google.com/overlap-slot',
  }, owner.tok, 409);
  assert.equal(overlapErr.error, 'INTERVIEW_SLOT_CONFLICT');
  const movedTime = new Date(Date.now() + 2 * 86400_000).toISOString();
  const moved = await call('hiring/interviews/reschedule', {
    roundId: round1.id, planVersion: round1.planVersion, scheduledAt: movedTime,
  }, owner.tok, 200);
  assert.equal(moved.planVersion, round1.planVersion + 1);
  const movedRevisions = await call(`hiring/interviews/revisions?roundId=${round1.id}`, null, owner.tok, 200);
  assert.equal(movedRevisions.revisions.length, 2);
  await call('hiring/interviews/reschedule', {
    roundId: round1.id, planVersion: round1.planVersion, scheduledAt: movedTime,
  }, owner.tok, 409);
  // Cancel requires matching planVersion (400 missing, 409 stale, 200 matching).
  await call('hiring/interviews/cancel', { roundId: round1.id }, owner.tok, 400);
  await call('hiring/interviews/cancel', { roundId: round1.id, planVersion: round1.planVersion }, owner.tok, 409);
  await call('hiring/interviews/cancel', { roundId: round1.id, planVersion: moved.planVersion }, owner.tok, 200);
  await call('hiring/interviews/reschedule', {
    roundId: round1.id, planVersion: moved.planVersion, scheduledAt: movedTime,
  }, owner.tok, 409);
  // Append-only immutability on interview_plan_revision enforced even against privileged SQL.
  await runAdminSql(`UPDATE mf_hiring.interview_round SET outcome_notes='PRIVATE' WHERE id='${round1.id}';`);
  await app.close();
  db.stop();
  try {
    assert.throws(
      () => db.sql(`DELETE FROM mf_hiring.interview_plan_revision WHERE round_id='${round1.id}';`),
      /IMMUTABLE_REVISION_LEDGER/i,
    );
  } finally {
    db.start();
    app = await startApi({ port: 0, authPool: db.authPool });
  }
  const candRounds = await call(`hiring/interviews?applicationId=${submitted.id}`, null, candidate.tok, 200);
  assert.equal(candRounds.rounds.length, 1);
  assert.equal(candRounds.rounds[0].outcomeNotes, undefined);
  const ownerRounds = await call(`hiring/interviews?applicationId=${submitted.id}`, null, owner.tok, 200);
  assert.equal(ownerRounds.rounds[0].outcomeNotes, 'PRIVATE');
  const advRounds = await call(`hiring/interviews?applicationId=${submitted.id}`, null, advisor.tok, 200);
  assert.equal(advRounds.rounds.length, 0);

  // MF-097: Two-party inquiry messages isolated from third parties
  const message = { applicationId: submitted.id, body: 'Will lens kit rental be covered?',
    requestId: '398f0be6-14da-4935-bf26-b279029ee32c' };
  const [sent, retry] = await Promise.all([1,2].map(() => call('hiring/messages/send', message, candidate.tok, 201)));
  assert.deepEqual(retry, sent);
  await call('hiring/messages/send', {...message,body:'Different'}, candidate.tok, 409);
  await call('hiring/messages/send', message, owner.tok, 409);
  const inbox = await call('hiring/notifications', null, owner.tok, 200);
  assert.equal(inbox.inbox.filter(n=>n.eventType==='INQUIRY_MESSAGE').length,1);
  await call('hiring/messages/send', {
    applicationId: submitted.id,
    body: 'Intruder trying to post.',
  }, advisor.tok, 403);
  const ownerMsgs = await call(`hiring/messages?applicationId=${submitted.id}`, null, owner.tok, 200);
  assert.equal(ownerMsgs.messages.length, 1);
  assert.equal(ownerMsgs.messages[0].mine, false);
  await call(`hiring/messages?applicationId=${submitted.id}`, null, advisor.tok, 403);

  // MF-052 / MF-166: Mandatory security notifications locked; optional toggleable; inbox readable & mark-read
  await call('hiring/notifications/preferences', {
    eventType: 'VAULT_SECURITY',
    inApp: false,
    email: true,
  }, candidate.tok, 400);
  await call('hiring/notifications/preferences', {
    eventType: 'INQUIRY_MESSAGE',
    inApp: false,
    email: true,
  }, candidate.tok, 200);
  const candNotifs = await call('hiring/notifications', null, candidate.tok, 200);
  assert.ok(candNotifs.inbox.length >= 2, 'Expected application status + interview notifications');
  const firstNotif = candNotifs.inbox[0];
  await call('hiring/notifications/read', { notificationId: firstNotif.id }, advisor.tok, 404);
  const readAck = await call('hiring/notifications/read', { notificationId: firstNotif.id }, candidate.tok, 200);
  assert.ok(readAck.readAt);

  // MF-119 / MF-121 / MF-122 / MF-124 / MF-037: Owner-only Studio Vault + step-up MFA + zero candidate membership
  await call('hiring/vault/create', {
    projectId: verifiedProject.id,
    storagePolicyOk: true,
    accessPolicyOk: true,
  }, owner.tok, 403); // No MFA yet -> MFA_STEP_UP_REQUIRED

  await runAdminSql(`
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
    FROM mf_identity.session WHERE account_id IN ('${owner.id}', '${advisor.id}') AND revoked_at IS NULL;
  `);
  await call('hiring/vault/create', {
    projectId: unverifiedProject.id,
    storagePolicyOk: true,
    accessPolicyOk: true,
  }, owner.tok, 403); // Unverified project blocked

  // Non-owner cannot create vault even with MFA
  await call('hiring/vault/create', {
    projectId: verifiedProject.id,
    storagePolicyOk: true,
    accessPolicyOk: true,
  }, advisor.tok, 403);

  // Incomplete policy creates PROVISIONING (not READY)
  // Concurrent calls without attemptId are distinct attempts (Finding #05/#06);
  // both return the exact same Vault ID/state/version while advancing probe timestamps.
  const [vault1, simultaneous] = await Promise.all([1,2].map(() => call('hiring/vault/create', {
    projectId: verifiedProject.id,
    storagePolicyOk: true,
    accessPolicyOk: false,
  }, owner.tok, 201)));
  assert.equal(vault1.id, simultaneous.id);
  assert.equal(vault1.projectId, simultaneous.projectId);
  assert.equal(vault1.ownerId, simultaneous.ownerId);
  assert.equal(vault1.status, simultaneous.status);
  assert.equal(vault1.storagePolicyOk, simultaneous.storagePolicyOk);
  assert.equal(vault1.accessPolicyOk, simultaneous.accessPolicyOk);
  assert.equal(vault1.lastFailureReason, simultaneous.lastFailureReason);
  assert.equal(vault1.version, simultaneous.version);
  assert.equal(vault1.candidateMemberCount, simultaneous.candidateMemberCount);
  assert.notEqual(vault1.attemptId, simultaneous.attemptId);
  assert.equal((await call('hiring/vault', null, owner.tok, 200)).vaults.length, 1);
  assert.equal((await call('opportunities/detail?id='+opp.id, null, advisor.tok, 200)).opportunity.id, opp.id);
  assert.equal(vault1.status, 'PROVISIONING');
  assert.equal(vault1.candidateMemberCount, 0);

  const premature = await call('hiring/vault/grant', {
    vaultId: vault1.id, granteeId: advisor.id, scope: 'READ_METADATA', ttlMinutes: 30,
  }, owner.tok, 403);
  assert.equal(premature.error, 'VAULT_NOT_READY');
  assert.deepEqual((await call('hiring/vault', null, advisor.tok, 200)).vaults, []);

  // Retry is idempotent -> returns exact same Vault ID
  const vaultRetry = await call('hiring/vault/create', {
    projectId: verifiedProject.id,
    storagePolicyOk: true,
    accessPolicyOk: true,
  }, owner.tok, 201);
  assert.equal(vaultRetry.id, vault1.id);
  assert.equal(vaultRetry.status, 'READY');
  assert.equal(vaultRetry.version, vault1.version + 1);
  const replay = await call('hiring/vault/create', {
    projectId: verifiedProject.id, storagePolicyOk: false, accessPolicyOk: false,
  }, owner.tok, 201);
  assert.equal(replay.id, vaultRetry.id);
  assert.equal(replay.status, 'READY');
  assert.equal(replay.storagePolicyOk, true);
  assert.equal(replay.accessPolicyOk, true);
  assert.equal(replay.version, vaultRetry.version);
  assert.equal(replay.lastAttemptId, vaultRetry.lastAttemptId);
  assert.equal(replay.attemptId, vaultRetry.lastAttemptId);
  assert.equal(replay.replayed, true);

  // Active candidate strictly blocked from temporary Vault grant (NO_CANDIDATE_VAULT_MEMBERSHIP)
  const candGrantErr = await call('hiring/vault/grant', {
    vaultId: vault1.id,
    granteeId: candidate.id,
    scope: 'READ_METADATA',
    ttlMinutes: 30,
  }, owner.tok, 403);
  assert.equal(candGrantErr.error, 'NO_CANDIDATE_VAULT_MEMBERSHIP');

  // Non-candidate third-party advisor gets scoped temporary grant -> can see vault via list_my_vaults
  const grant = await call('hiring/vault/grant', {
    vaultId: vault1.id,
    granteeId: advisor.id,
    scope: 'READ_METADATA',
    ttlMinutes: 30,
  }, owner.tok, 201);
  assert.equal(grant.isCandidateMembership, false);
  const advVaults = await call('hiring/vault', null, advisor.tok, 200);
  assert.equal(advVaults.vaults.length, 1);
  assert.equal(advVaults.vaults[0].projectTitle, 'Monsoon Echoes');
  assert.equal(advVaults.vaults[0].isOwner, false);
  assert.equal(advVaults.vaults[0].grants.length, 1);

  // No cleanup worker runs here. Expire one grant while an adjacent one remains live.
  const adjacent = await call('hiring/vault/grant', {
    vaultId: vault1.id, granteeId: reviewer.id, scope: 'READ_METADATA', ttlMinutes: 30,
  }, owner.tok, 201);
  assert.equal((await call('hiring/vault', null, reviewer.tok, 200)).vaults.length, 1);
  await runAdminSql(`UPDATE mf_vault.vault_grant SET starts_at=now()-interval '2 hours',
    expires_at=now()-interval '1 minute' WHERE id='${adjacent.id}';`);
  assert.deepEqual((await call('hiring/vault', null, reviewer.tok, 200)).vaults, []);
  assert.equal((await call('hiring/vault', null, advisor.tok, 200)).vaults.length, 1);

  // Immediate grant revocation removes visibility
  await call('hiring/vault/revoke', { grantId: grant.id }, owner.tok, 200);
  const advVaultsAfter = await call('hiring/vault', null, advisor.tok, 200);
  assert.equal(advVaultsAfter.vaults.length, 0);

  await call('hiring/vault/grant', {
    vaultId: vault1.id, granteeId: advisor.id, scope: 'READ_METADATA', ttlMinutes: 30,
  }, owner.tok, 201);
  await runAdminSql(`UPDATE mf_vault.studio_vault SET status='SUSPENDED' WHERE id='${vault1.id}';`);
  assert.deepEqual((await call('hiring/vault', null, advisor.tok, 200)).vaults, []);
  const suspended = await call('hiring/vault/create', {
    projectId: verifiedProject.id, storagePolicyOk: true, accessPolicyOk: true,
  }, owner.tok, 201);
  assert.equal(suspended.status, 'SUSPENDED');
  await runAdminSql(`UPDATE mf_vault.studio_vault SET status='READY' WHERE id='${vault1.id}';`);
  assert.deepEqual((await call('hiring/vault', null, advisor.tok, 200)).vaults, []);

  // Revoked MFA assertion immediately denies privileged Vault actions
  await runAdminSql(`UPDATE mf_identity.mfa_assertion SET revoked_at=now() WHERE account_id='${owner.id}';`);
  await call('hiring/vault/grant', {
    vaultId: vault1.id,
    granteeId: advisor.id,
    scope: 'READ_METADATA',
    ttlMinutes: 30,
  }, owner.tok, 403);

  // MF-085 / MF-086: Respectful message required on REJECTED; withdrawal works and frees re-apply
  await call('hiring/applications/decide', {
    applicationId: submitted.id,
    nextStatus: 'REJECTED',
    expectedVersion: shortlisted.version,
    respectfulMessage: 'No',
  }, owner.tok, 400);

  const withdrawn = await call('hiring/applications/withdraw', {
    applicationId: submitted.id,
  }, candidate.tok, 200);
  assert.equal(withdrawn.status, 'WITHDRAWN');

  await call('hiring/applications/decide', {
    applicationId: submitted.id, expectedVersion: shortlisted.version, nextStatus: 'INTERVIEWING',
  }, owner.tok, 409);
  const reapplied = await call('hiring/applications/submit', payload, candidate.tok, 201);
  assert.notEqual(reapplied.id, submitted.id);
  const baseForRace = await app.getUrl();
  const decisions = await Promise.all(['SHORTLISTED', 'REJECTED'].map(nextStatus =>
    fetch(baseForRace + '/api/v1/hiring/applications/decide', {
      method: 'POST', headers: { authorization: 'Bearer '+owner.tok, 'content-type': 'application/json' },
      body: JSON.stringify({ applicationId: reapplied.id, expectedVersion: reapplied.version,
        nextStatus, respectfulMessage: 'Thank you for your work.' }),
    }).then(async r => { await r.json(); return r.status; })));
  assert.deepEqual(decisions.sort(), [200,409]);
  const notices = await call('hiring/notifications', null, candidate.tok, 200);
  assert.equal(notices.inbox.filter(n => n.resourceRef===reapplied.id && n.eventType==='APPLICATION_STATUS').length, 1);

  // SQL CHECK directly blocks automated consequential hiring decision without human_actor_id
  await app.close();
  db.stop();
  try {
    assert.throws(
      () => db.sql(
        `INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
         VALUES (gen_random_uuid(), '${opp.id}', '${verifiedProject.id}', '${owner.id}', '${candidate.id}', 'PROVISIONAL_PENDING_REVIEW', 'REJECTED', NULL);`,
      ),
      /check constraint|human_actor_id/i,
    );
  } finally {
    db.start();
    app = await startApi({ port: 0, authPool: db.authPool });
  }
});

test('0028 B06 delegation, availability, dual-coordinator race, inbox revocation, keyset, REC-13 & email outbox recovery', async t => {
  const { createLoopbackSmtpTransport, processNextEmailOutbox } = await import('../packages/hiring/email-outbox-worker.mjs');
  const { createServer } = await import('node:net');
  const { once } = await import('node:events');

  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const runAdminSql = async sqlText => {
    await app.close();
    db.stop();
    try { return db.sql(sqlText); } finally {
      db.start();
      app = await startApi({ port: 0, authPool: db.authPool });
    }
  };
  const call = async (path, body, token, expected) => {
    const res = await fetch(`${await app.getUrl()}/api/v1/${path}`, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };
  const setup = async (sub, email, handle, name) => {
    const reg = await call('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic', subject: sub, email,
    }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000091', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', {
      isAdultConfirmed: true, ageYears: 28,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const owner = await setup('d28-owner', 'o28@example.invalid', 'owner28', 'Owner 28');
  const coord = await setup('d28-coord', 'c28@example.invalid', 'coord28', 'Coord 28');
  const inboxDel = await setup('d28-inbox', 'i28@example.invalid', 'inbox28', 'Inbox 28');
  const cand = await setup('d28-cand', 'k28@example.invalid', 'cand28', 'Cand 28');
  const rev = await setup('d28-rev', 'r28@example.invalid', 'rev28', 'Rev 28');

  const proj = await call('opportunities/projects', { title: 'Coastal Unit', format: 'film', region: 'Hyderabad', primaryLanguage: 'telugu' }, owner.tok, 201);
  await runAdminSql(`
    INSERT INTO mf_profile.badge(id,account_id,tier,issuer,scope,expires_at,disclosure,verification_source)
    VALUES (gen_random_uuid(),'${cand.id}','PERSONAL_IDENTITY','synthetic-review','identity',now()+interval '1 hour','Synthetic test','syn-case');
    INSERT INTO mf_profile.admin_capability(account_id,capability,starts_at,expires_at)
    VALUES ('${rev.id}','opportunities',now()-interval '1 minute',now()+interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
    SELECT gen_random_uuid(),account_id,id,issuer,subject,audience,ARRAY['totp'],now()-interval '5 seconds',now()+interval '30 minutes'
    FROM mf_identity.session WHERE account_id='${rev.id}' AND revoked_at IS NULL LIMIT 1;
  `);
  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: proj.id, expectedVersion: proj.version, evidenceRef: 'syn-28' }, rev.tok, 200);
  const opp = await call('opportunities/create', {
    projectId: proj.id, craftId: 'editor', title: 'Lead Editor', duties: 'Cut feature film.',
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amountMin: 3000, amountMax: 5000, payBasis: 'DAY',
  }, owner.tok, 201);
  await call('opportunities/transition', { opportunityId: opp.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner.tok, 200);
  await call('opportunities/transition', { opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner.tok, 200);
  const task = await call('opportunities/assessments/tasks', { opportunityId: opp.id, craftId: 'editor', title: 'Cut test', durationMinutes: 15 }, owner.tok, 201);
  await call('opportunities/assessments/attempt', { taskId: task.id, submissionSummary: 'Submitted cut notes' }, cand.tok, 201);

  const submitted = await call('hiring/applications/submit', {
    opportunityId: opp.id, coverNote: 'Ready to cut.', qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW', contactConsentEmail: true,
  }, cand.tok, 201);
  await call('hiring/applications/decide', {
    applicationId: submitted.id, nextStatus: 'SHORTLISTED', expectedVersion: 1, internalNotes: 'SECRET_OWNER_NOTE_28',
  }, owner.tok, 200);

  // REC-13: Direct mf_auth SELECT on internal_notes MUST fail 42501, while SECURITY DEFINER list_my_applications works for owner.
  const cAuth = await db.authPool.connect();
  try {
    await cAuth.query('BEGIN');
    await cAuth.query("SELECT set_config('manfund.account_id',$1,true)", [owner.id]);
    await assert.rejects(() => cAuth.query('SELECT internal_notes FROM mf_hiring.application WHERE id=$1', [submitted.id]), { code: '42501' });
  } finally {
    await cAuth.query('ROLLBACK');
    cAuth.release();
  }
  const ownerApps = await call('hiring/applications', null, owner.tok, 200);
  assert.equal(ownerApps.applications[0].internalNotes, 'SECRET_OWNER_NOTE_28');

  // REC-08: Self-delegation denied; grant distinct COORDINATOR & INBOX_RESPONDER delegates.
  await call('hiring/delegates/grant', { projectId: proj.id, delegateId: owner.id, scope: 'COORDINATOR', ttlMinutes: 60 }, owner.tok, 400);
  const coordGrant = await call('hiring/delegates/grant', { projectId: proj.id, delegateId: coord.id, scope: 'COORDINATOR', ttlMinutes: 60 }, owner.tok, 201);
  const inboxGrant = await call('hiring/delegates/grant', { projectId: proj.id, delegateId: inboxDel.id, scope: 'INBOX_RESPONDER', ttlMinutes: 60 }, owner.tok, 201);

  // Delegates CANNOT read internalNotes, email, or make consequential hiring decisions!
  const coordApps = await call('hiring/applications', null, coord.tok, 200);
  assert.equal(coordApps.applications.length, 1);
  assert.equal(coordApps.applications[0].isDelegate, true);
  assert.equal(coordApps.applications[0].canCoordinate, true);
  assert.equal(coordApps.applications[0].internalNotes, undefined);
  assert.equal(coordApps.applications[0].applicantEmail, undefined);
  await call('hiring/applications/decide', { applicationId: submitted.id, nextStatus: 'REJECTED', expectedVersion: 2, respectfulMessage: 'No thanks' }, coord.tok, 403);

  // Cal.com availability window: reject outside window, accept inside window.
  const nextMon = new Date();
  nextMon.setUTCDate(nextMon.getUTCDate() + ((8 - nextMon.getUTCDay()) % 7 || 7));
  nextMon.setUTCHours(5, 30, 0, 0); // 11:00 IST on Monday
  const outsideMon = new Date(nextMon.getTime());
  outsideMon.setUTCHours(15, 0, 0, 0); // 20:30 IST (outside 10:00–18:00 IST)
  await call('hiring/availability', { dayOfWeek: 1, startMinute: 600, endMinute: 1080, timezone: 'Asia/Kolkata' }, owner.tok, 201);
  const outsideRes = await call('hiring/interviews/schedule', {
    applicationId: submitted.id, roundNumber: 1, title: 'Too late', scheduledAt: outsideMon.toISOString(), durationMinutes: 30, coordinatorId: owner.id,
  }, coord.tok, 409);
  assert.equal(outsideRes.error, 'OUTSIDE_AVAILABILITY_WINDOW');

  // Dual-coordinator race: owner & delegated coordinator race overlapping slots on host=owner.id -> exactly 201 + 409 INTERVIEW_SLOT_CONFLICT!
  const baseUrl = await app.getUrl();
  const raceRes = await Promise.all([
    fetch(`${baseUrl}/api/v1/hiring/interviews/schedule`, {
      method: 'POST', headers: { authorization: `Bearer ${owner.tok}`, 'content-type': 'application/json' },
      body: JSON.stringify({ applicationId: submitted.id, roundNumber: 1, title: 'Owner slot', scheduledAt: nextMon.toISOString(), durationMinutes: 30, coordinatorId: owner.id }),
    }).then(async r => ({ status: r.status, body: await r.json() })),
    fetch(`${baseUrl}/api/v1/hiring/interviews/schedule`, {
      method: 'POST', headers: { authorization: `Bearer ${coord.tok}`, 'content-type': 'application/json' },
      body: JSON.stringify({ applicationId: submitted.id, roundNumber: 1, title: 'Coord slot', scheduledAt: new Date(nextMon.getTime() + 15 * 60_000).toISOString(), durationMinutes: 30, coordinatorId: owner.id }),
    }).then(async r => ({ status: r.status, body: await r.json() })),
  ]);
  const statuses = raceRes.map(r => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);
  const winner = raceRes.find(r => r.status === 201).body;
  const loser = raceRes.find(r => r.status === 409).body;
  assert.equal(winner.planVersion, 1);
  assert.match(loser.error, /INTERVIEW_SLOT_CONFLICT|DUPLICATE_RECORD/);

  // Revoke coordinator delegate -> RLS hides round completely (404 INTERVIEW_NOT_FOUND, zero info leak).
  await call('hiring/delegates/revoke', { delegateGrantId: coordGrant.id }, owner.tok, 200);
  await call('hiring/interviews/reschedule', { roundId: winner.id, planVersion: 1, scheduledAt: new Date(nextMon.getTime() + 60 * 60_000).toISOString() }, coord.tok, 404);

  // REC-09 & REC-14: Delegated inbox reply, delivery/read separation, keyset pagination, revoke -> old notification 403 DELEGATE_REVOKED.
  const m1 = await call('hiring/messages/send', { applicationId: submitted.id, body: 'Hello from applicant' }, cand.tok, 201);
  assert.ok(m1.deliveredAt);
  assert.equal(m1.readAt, null);
  const m2 = await call('hiring/messages/send', { applicationId: submitted.id, body: 'Hello from inbox delegate' }, inboxDel.tok, 201);
  assert.equal(m2.senderId, inboxDel.id);
  await call('hiring/messages/read', { applicationId: submitted.id }, cand.tok, 200);
  const p1 = await call(`hiring/messages?applicationId=${submitted.id}&limit=1`, null, cand.tok, 200);
  assert.equal(p1.messages.length, 1);
  assert.equal(p1.messages[0].id, m2.id);
  assert.ok(p1.messages[0].readAt);
  assert.ok(p1.nextCursor);
  const p2 = await call(`hiring/messages?applicationId=${submitted.id}&limit=1&cursor=${encodeURIComponent(p1.nextCursor)}`, null, cand.tok, 200);
  assert.equal(p2.messages.length, 1);
  assert.equal(p2.messages[0].id, m1.id);
  await call(`hiring/messages?applicationId=${submitted.id}&cursor=bad`, null, cand.tok, 400);

  // Seed a notification targeting inboxDel for this inquiry, verify open=200 before revoke and 403 DELEGATE_REVOKED after!
  await runAdminSql(`
    INSERT INTO mf_hiring.notification_inbox(id,recipient_id,event_type,title,summary,resource_ref,idempotency_key)
    VALUES ('82000000-0000-4000-8000-000000000099','${inboxDel.id}','INQUIRY_MESSAGE','Delegate alert','Check thread','${submitted.id}','del-open-test-28');
  `);
  await call('hiring/notifications/open?notificationId=82000000-0000-4000-8000-000000000099', null, inboxDel.tok, 200);
  await call('hiring/delegates/revoke', { delegateGrantId: inboxGrant.id }, owner.tok, 200);
  const revOpen = await call('hiring/notifications/open?notificationId=82000000-0000-4000-8000-000000000099', null, inboxDel.tok, 403);
  assert.equal(revOpen.error, 'DELEGATE_REVOKED');
  await call(`hiring/messages?applicationId=${submitted.id}`, null, inboxDel.tok, 403);

  // MF-166: Transactional email outbox outage -> recovery -> single logical email & dedup!
  const deadPortSrv = createServer().listen(0, '127.0.0.1');
  await once(deadPortSrv, 'listening');
  const deadPort = deadPortSrv.address().port;
  await new Promise(resolve => deadPortSrv.close(resolve));
  const deadTransport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: deadPort });
  const failTick = await processNextEmailOutbox(db.workerPool, deadTransport, { maxAttempts: 3 });
  assert.equal(failTick.processed, true);
  assert.equal(failTick.status, 'PENDING');
  deadTransport.close();

  // Recovery via minimal local loopback SMTP sink (zero external emails, exact message count asserted).
  const received = [];
  const smtpSrv = createServer(sock => {
    let buf = '';
    let inData = false;
    let msg = '';
    sock.write('220 localhost ESMTP synthetic\r\n');
    sock.on('data', chunk => {
      buf += chunk.toString('utf8');
      if (inData) {
        msg += chunk.toString('utf8');
        if (msg.includes('\r\n.\r\n')) {
          received.push(msg);
          inData = false;
          sock.write('250 2.0.0 OK\r\n');
        }
        return;
      }
      const line = buf; buf = '';
      if (/^(EHLO|HELO)/i.test(line)) sock.write('250 localhost\r\n');
      else if (/^(MAIL FROM|RCPT TO)/i.test(line)) sock.write('250 OK\r\n');
      else if (/^DATA/i.test(line)) { inData = true; msg = ''; sock.write('354 End data\r\n'); }
      else if (/^QUIT/i.test(line)) sock.end('221 Bye\r\n');
    });
  }).listen(0, '127.0.0.1');
  await once(smtpSrv, 'listening');
  t.after(() => smtpSrv.close());
  const okTransport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: smtpSrv.address().port });
  const okTick = await processNextEmailOutbox(db.workerPool, okTransport, { maxAttempts: 3 });
  assert.equal(okTick.processed, true);
  assert.equal(okTick.status, 'SENT');
  assert.equal(okTick.deduplicated, false);
  assert.equal(received.length, 1);
  assert.match(received[0], /X-Entity-Ref-ID:/);

  // Forced duplicate replay of the same event_id MUST deduplicate (0 second email sent).
  await db.workerPool.query("UPDATE mf_platform.outbox_event SET status='PENDING' WHERE event_id=$1", [okTick.eventId]);
  const replayTick = await processNextEmailOutbox(db.workerPool, okTransport, { maxAttempts: 3 });
  assert.equal(replayTick.status, 'SENT');
  assert.equal(replayTick.deduplicated, true);
  assert.equal(received.length, 1);
  okTransport.close();

  // MF-098: Worker role (mf_processor) MUST be denied direct execution of decide_application.
  await assert.rejects(
    db.workerPool.query(
      "SELECT mf_hiring.decide_application($1::uuid, 'REJECTED', 1, 'Automated worker reject', null, 'REJECT')",
      [submitted.id],
    ),
    { code: '42501' },
  );

  // MF-096: Cross-owner isolation — distinct actor (coord) cannot read applicant's application or contact consent.
  await call('hiring/applications/consent', {
    applicationId: submitted.id, contactConsentEmail: true, contactConsentPhone: false,
  }, cand.tok, 200);
  const ownerAppsCheck = await call('hiring/applications?scope=owner', null, coord.tok, 200);
  assert.equal((ownerAppsCheck.applications ?? []).some(a => a.id === submitted.id), false);
  await call('hiring/applications/consent', {
    applicationId: submitted.id, contactConsentEmail: false, contactConsentPhone: false,
  }, cand.tok, 200);

  // MF-124: Private draft opportunity title (even on an APPROVED project) must be completely absent from public search counts, items, and metadata.
  const secretDraftToken = 'ZxVaultOnlySecretDraft99';
  await call('opportunities/create', {
    projectId: proj.id,
    craftId: 'editor',
    title: secretDraftToken,
    duties: 'Confidential draft duties.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 1000,
    amountMax: 2000,
    payBasis: 'DAY',
  }, owner.tok, 201);
  const searchLeak = await call(`opportunities/search?q=${encodeURIComponent(secretDraftToken)}`, null, null, 200);
  assert.equal(searchLeak.total ?? 0, 0);
  assert.equal((searchLeak.items ?? []).length, 0);
  assert.equal(JSON.stringify(searchLeak).includes(secretDraftToken), false);
});
