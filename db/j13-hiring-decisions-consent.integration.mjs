import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

const sha256 = v => createHash('sha256').update(v).digest();

test('AT-J13-HIRING-DECISIONS-CONSENT full PG19 verification', async t => {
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
    const { code } = await call('auth/otp/issue', { phone: '+910000000091', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', {
      isAdultConfirmed: true,
      ageYears: 29,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    await call('profile/handles/reserve', { handle: subject.replace(/[^a-z0-9]/g, '').slice(0, 14) }, tok, 201);
    await call('profile/create', { stageName, bio: `Synthetic bio for ${stageName}` }, tok, 201);
    return { id: reg.account.accountId, tok, email };
  };

  const owner1 = await setupAccount('j13-owner1', 'owner1.j13@example.invalid', 'Producer Kavya');
  const reviewer2 = await setupAccount('j13-rev2', 'rev2.j13@example.invalid', 'Line Producer Dev');
  const coord = await setupAccount('j13-coord', 'coord.j13@example.invalid', 'Coordinator Tara');
  const inboxDel = await setupAccount('j13-inbox', 'inbox.j13@example.invalid', 'Inbox Responder Neel');
  const owner2 = await setupAccount('j13-owner2', 'owner2.j13@example.invalid', 'Other Producer Vikram');
  const cand1 = await setupAccount('j13-cand1', 'cand1.j13@example.invalid', 'DP Rohan');
  const cand2 = await setupAccount('j13-cand2', 'cand2.j13@example.invalid', 'DP Meera');
  const admin = await setupAccount('j13-admin', 'admin.j13@example.invalid', 'Opp Reviewer Sana');

  const proj1 = await call('opportunities/projects', {
    title: 'Harbour Lights', format: 'film', region: 'Hyderabad', primaryLanguage: 'telugu',
  }, owner1.tok, 201);
  const proj2 = await call('opportunities/projects', {
    title: 'Other Film', format: 'film', region: 'Mumbai', primaryLanguage: 'hindi',
  }, owner2.tok, 201);

  await runAdminSql(`
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
    VALUES ('${admin.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
    FROM mf_identity.session WHERE account_id = '${admin.id}' AND revoked_at IS NULL LIMIT 1;
    INSERT INTO mf_profile.badge(id, account_id, tier, issuer, scope, expires_at, disclosure, verification_source) VALUES
      (gen_random_uuid(), '${cand1.id}', 'PERSONAL_IDENTITY', 'synthetic-review', 'identity', now() + interval '30 days', 'Synthetic test', 'syn-j13-1'),
      (gen_random_uuid(), '${cand2.id}', 'PERSONAL_IDENTITY', 'synthetic-review', 'identity', now() + interval '30 days', 'Synthetic test', 'syn-j13-2');
  `);

  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: proj1.id, expectedVersion: proj1.version, evidenceRef: 'ev-j13-1' }, admin.tok, 200);
  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: proj2.id, expectedVersion: proj2.version, evidenceRef: 'ev-j13-2' }, admin.tok, 200);

  const opp1 = await call('opportunities/create', {
    projectId: proj1.id, craftId: 'cinematographer', title: 'Director of Photography', duties: 'Principal shoot',
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amountMin: 4000, amountMax: 6000, payBasis: 'DAY',
  }, owner1.tok, 201);
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner1.tok, 200);
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner1.tok, 200);

  const opp2 = await call('opportunities/create', {
    projectId: proj2.id, craftId: 'cinematographer', title: '2nd Unit DP', duties: 'Exteriors',
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amountMin: 3000, amountMax: 5000, payBasis: 'DAY',
  }, owner2.tok, 201);
  await call('opportunities/transition', { opportunityId: opp2.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner2.tok, 200);
  await call('opportunities/transition', { opportunityId: opp2.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner2.tok, 200);

  const task1 = await call('opportunities/assessments/tasks', {
    opportunityId: opp1.id, craftId: 'cinematographer', title: 'Night Lighting Study', durationMinutes: 15,
  }, owner1.tok, 201);
  await call('opportunities/assessments/attempt', { taskId: task1.id, submissionSummary: 'Cand1 study' }, cand1.tok, 201);
  await call('opportunities/assessments/attempt', { taskId: task1.id, submissionSummary: 'Cand2 study' }, cand2.tok, 201);

  // Opening plan v1 BEFORE cand1 applies
  const planV1 = await call('hiring/plans', {
    opportunityId: opp1.id,
    expectedVersion: 0,
    rounds: [
      { title: 'Portfolio Screen', evaluatorId: owner1.id, optional: false },
    ],
  }, owner1.tok, 201);
  assert.equal(planV1.version, 1);

  // Grant delegates: DECISION_REVIEWER, COORDINATOR, INBOX_RESPONDER
  const revGrant = await call('hiring/delegates/grant', { projectId: proj1.id, delegateId: reviewer2.id, scope: 'DECISION_REVIEWER', ttlMinutes: 120 }, owner1.tok, 201);
  const coordGrant = await call('hiring/delegates/grant', { projectId: proj1.id, delegateId: coord.id, scope: 'COORDINATOR', ttlMinutes: 120 }, owner1.tok, 201);
  const inboxGrant = await call('hiring/delegates/grant', { projectId: proj1.id, delegateId: inboxDel.id, scope: 'INBOX_RESPONDER', ttlMinutes: 120 }, owner1.tok, 201);
  assert.equal(revGrant.scope, 'DECISION_REVIEWER');
  assert.equal(coordGrant.scope, 'COORDINATOR');
  assert.equal(inboxGrant.scope, 'INBOX_RESPONDER');

  // 1. Submit cand1 & cand2 apps (plan v1 snapshotted)
  const app1 = await call('hiring/applications/submit', {
    opportunityId: opp1.id, qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW', coverNote: 'Cand1 note', contactConsentEmail: false,
  }, cand1.tok, 201);
  const app2 = await call('hiring/applications/submit', {
    opportunityId: opp1.id, qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW', coverNote: 'Cand2 note', contactConsentEmail: true,
  }, cand2.tok, 201);

  // Verify effectivePlanVersion = 1 on app1
  let o1Apps = await call('hiring/applications', null, owner1.tok, 200);
  let a1View = o1Apps.applications.find(a => a.id === app1.id);
  assert.equal(a1View.effectivePlanVersion, 1);
  assert.equal(a1View.planAgreementRevision, 1);

  // Edit opening plan to v2 AFTER cand1 started -> cand1 MUST remain grandfathered at v1!
  const planV2 = await call('hiring/plans', {
    opportunityId: opp1.id,
    expectedVersion: 1,
    rounds: [
      { title: 'Portfolio Screen', evaluatorId: owner1.id, optional: false },
      { title: 'Director Panel', evaluatorId: coord.id, optional: false },
    ],
  }, owner1.tok, 201);
  assert.equal(planV2.version, 2);
  const agreedBefore = await call(`hiring/plans/agreement?applicationId=${app1.id}`, null, cand1.tok, 200);
  assert.equal(agreedBefore.planVersion, 1);
  assert.equal(agreedBefore.rounds.length, 1);

  // 2. Scoped data sharing consent (candidate, recipient, project, purpose, category, time, revocation)
  await call('hiring/applications/consent', {
    applicationId: app1.id, projectId: proj2.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 403);
  await call('hiring/applications/consent', {
    applicationId: app1.id, candidateId: cand2.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 403);
  await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner2.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 403);
  await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'MARKETING', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 400);
  await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'ID_SCAN',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 400);
  await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  }, cand1.tok, 400);
  await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    startsAt: new Date(Date.now() + 7200_000).toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 400);

  // Future startsAt window MUST keep email hidden until startsAt arrives
  const futureGrantRes = await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    startsAt: new Date(Date.now() + 3600_000).toISOString(),
    expiresAt: new Date(Date.now() + 7200_000).toISOString(),
  }, cand1.tok, 200);
  assert.equal(futureGrantRes.contactConsentEmail, false);
  assert.equal((await call('hiring/applications', null, owner1.tok, 200)).applications.find(a => a.id === app1.id).applicantEmail, undefined);
  // OFFER_PREPARATION-only EMAIL grant MUST keep email hidden while no offer exists
  const offerOnlyGrantRes = await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'OFFER_PREPARATION', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }, cand1.tok, 200);
  assert.equal((await call('hiring/applications', null, owner1.tok, 200)).applications.find(a => a.id === app1.id).applicantEmail, undefined);
  const offerOnlyGrantId = offerOnlyGrantRes.consentGrants.find(g => g.recipientId === owner1.id && g.purpose === 'OFFER_PREPARATION' && !g.revokedAt).id;
  await call('hiring/applications/consent', {
    applicationId: app1.id, consentId: offerOnlyGrantId, revoke: true, revocationReason: 'Done checking offer-only gate',
  }, cand1.tok, 200);

  // Grant EMAIL to owner1 for INTERVIEW_COORDINATION and EMAIL to reviewer2 for HIRING_REVIEW
  const cGrantOwner = await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: owner1.id, purpose: 'INTERVIEW_COORDINATION', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
  }, cand1.tok, 200);
  const ownerEmailGrantId = cGrantOwner.consentGrants.find(g => g.recipientId === owner1.id && g.category === 'EMAIL' && !g.revokedAt).id;
  const cGrantRev2 = await call('hiring/applications/consent', {
    applicationId: app1.id, recipientId: reviewer2.id, purpose: 'HIRING_REVIEW', category: 'EMAIL',
    expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
  }, cand1.tok, 200);
  const rev2EmailGrantId = cGrantRev2.consentGrants.find(g => g.recipientId === reviewer2.id && g.category === 'EMAIL' && !g.revokedAt).id;

  // Owner1 sees email (and only own consent grant); reviewer2 sees email (and only own consent grant); coord sees NO email
  o1Apps = await call('hiring/applications', null, owner1.tok, 200);
  a1View = o1Apps.applications.find(a => a.id === app1.id);
  assert.equal(a1View.applicantEmail, cand1.email);
  assert.equal(a1View.consentGrants.every(g => g.recipientId === owner1.id), true);

  const r2Apps = await call('hiring/applications', null, reviewer2.tok, 200);
  const a1Rev2 = r2Apps.applications.find(a => a.id === app1.id);
  assert.equal(a1Rev2.applicantEmail, cand1.email);
  assert.equal(a1Rev2.internalNotes, undefined);
  assert.equal(a1Rev2.consentGrants.every(g => g.recipientId === reviewer2.id), true);

  const coordApps = await call('hiring/applications', null, coord.tok, 200);
  assert.equal(coordApps.applications.find(a => a.id === app1.id).applicantEmail, undefined);

  // Direct DB check on has_active_data_consent scope dimensions (wrong purpose, category, project, recipient)
  const chkClient = await db.authPool.connect();
  try {
    const res = await chkClient.query(
      `SELECT
         mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'INTERVIEW_COORDINATION', 'EMAIL') AS exact_ok,
         mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'OFFER_PREPARATION', 'EMAIL') AS wrong_purpose,
         mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'INTERVIEW_COORDINATION', 'PHONE') AS wrong_category,
         mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $4::uuid, 'INTERVIEW_COORDINATION', 'EMAIL') AS wrong_project,
         mf_hiring.has_active_data_consent($1::uuid, $5::uuid, $3::uuid, 'INTERVIEW_COORDINATION', 'EMAIL') AS wrong_recipient`,
      [app1.id, owner1.id, proj1.id, proj2.id, owner2.id],
    );
    assert.deepEqual(res.rows[0], {
      exact_ok: true, wrong_purpose: false, wrong_category: false, wrong_project: false, wrong_recipient: false,
    });
  } finally {
    chkClient.release();
  }

  // Revoking owner1's consent immediately strips email; re-revoke returns 409
  await call('hiring/applications/consent', {
    applicationId: app1.id, consentId: ownerEmailGrantId, revoke: true, revocationReason: 'Switching contact channel',
  }, cand1.tok, 200);
  await call('hiring/applications/consent', {
    applicationId: app1.id, consentId: ownerEmailGrantId, revoke: true,
  }, cand1.tok, 409);
  o1Apps = await call('hiring/applications', null, owner1.tok, 200);
  assert.equal(o1Apps.applications.find(a => a.id === app1.id).applicantEmail, undefined);
  // reviewer2's separate grant remains intact while rev2 is active
  assert.equal((await call('hiring/applications', null, reviewer2.tok, 200)).applications.find(a => a.id === app1.id).applicantEmail, cand1.email);

  // Attempting to mutate binding fields or un-revoke a revoked consent row is forbidden
  const mutClient = await db.authPool.connect();
  try {
    await mutClient.query('BEGIN');
    await mutClient.query("SELECT set_config('manfund.account_id',$1,true)", [cand1.id]);
    await assert.rejects(
      mutClient.query("UPDATE mf_hiring.data_sharing_consent SET purpose='OFFER_PREPARATION' WHERE id=$1", [rev2EmailGrantId]),
      { code: '42501' },
    );
    await mutClient.query('ROLLBACK');
    await mutClient.query('BEGIN');
    await mutClient.query("SELECT set_config('manfund.account_id',$1,true)", [cand1.id]);
    await assert.rejects(
      mutClient.query('UPDATE mf_hiring.data_sharing_consent SET revoked_at=NULL WHERE id=$1', [ownerEmailGrantId]),
      err => err.code === '23P01' && /CONSENT_ALREADY_REVOKED/.test(err.message),
    );
  } finally {
    await mutClient.query('ROLLBACK');
    mutClient.release();
  }

  // 3. Application identity preserved across withdrawal, reconsideration & interview rescheduling
  const withdrawn1 = await call('hiring/applications/withdraw', { applicationId: app1.id }, cand1.tok, 200);
  assert.equal(withdrawn1.id, app1.id);
  assert.equal(withdrawn1.status, 'WITHDRAWN');

  // Direct jump from WITHDRAWN -> SHORTLISTED or missing reason denied
  await call('hiring/applications/decide', {
    applicationId: app1.id, nextStatus: 'SHORTLISTED', expectedVersion: withdrawn1.version,
    respectfulMessage: 'Trying to skip review',
  }, owner1.tok, 409);
  await call('hiring/applications/decide', {
    applicationId: app1.id, nextStatus: 'UNDER_REVIEW', expectedVersion: withdrawn1.version,
    reconsider: true, reason: '', respectfulMessage: 'Reopening without reason',
  }, owner1.tok, 400);

  // Reconsider WITHDRAWN -> UNDER_REVIEW preserving SAME app1.id!
  const reopened1 = await call('hiring/applications/decide', {
    applicationId: app1.id, nextStatus: 'UNDER_REVIEW', expectedVersion: withdrawn1.version,
    reconsider: true, reason: 'CANDIDATE_WITHDREW_IN_ERROR', respectfulMessage: 'Welcome back — we reopened your original application.',
    advisorySuggestion: 'AI score: 91/100 (advisory only)',
  }, owner1.tok, 200);
  assert.equal(reopened1.id, app1.id);
  assert.equal(reopened1.status, 'UNDER_REVIEW');
  assert.equal(reopened1.decisionReason, 'CANDIDATE_WITHDREW_IN_ERROR');
  assert.equal(reopened1.advisorySuggestion, 'AI score: 91/100 (advisory only)');
  // Advisory suggestion MUST stay hidden from candidate and DECISION_REVIEWER
  assert.equal((await call('hiring/applications', null, cand1.tok, 200)).applications.find(a => a.id === app1.id).advisorySuggestion, undefined);
  assert.equal((await call('hiring/applications', null, reviewer2.tok, 200)).applications.find(a => a.id === app1.id).advisorySuggestion, undefined);

  // Automated scoring stays strictly advisory (cannot decide/reject/shortlist)
  for (const badBody of [
    { automatedOnly: true },
    { automatedOnly: 'true' },
    { autoDecide: true },
    { automated: true },
    { isAutomated: true },
    { actorType: 'AI' },
    { actorType: 'SYSTEM' },
    { actorType: 'BOT' },
    { actorType: 'AUTO' },
    { actorType: 'ML' },
    { actorType: 'ALGORITHM' },
    { actorType: 'SCORING_ENGINE' },
  ]) {
    await call('hiring/applications/decide', {
      applicationId: app1.id, nextStatus: 'REJECTED', expectedVersion: reopened1.version,
      respectfulMessage: 'Automated rejection must fail', ...badBody,
    }, owner1.tok, 403);
  }
  // mf_processor MUST be denied on BOTH 6-arg and 8-arg decide_application
  const procClient = await db.workerPool.connect();
  try {
    await assert.rejects(
      procClient.query("SELECT mf_hiring.decide_application($1::uuid, 'REJECTED', $2, 'msg', NULL, NULL)", [app1.id, reopened1.version]),
      { code: '42501' },
    );
    await assert.rejects(
      procClient.query("SELECT mf_hiring.decide_application($1::uuid, 'REJECTED', $2, 'msg', NULL, NULL, 'AUTO', false)", [app1.id, reopened1.version]),
      { code: '42501' },
    );
  } finally {
    procClient.release();
  }

  // Non-deciding delegates (COORDINATOR, INBOX_RESPONDER) still get 403 FORBIDDEN on decide
  await call('hiring/applications/decide', {
    applicationId: app1.id, nextStatus: 'SHORTLISTED', expectedVersion: reopened1.version,
    respectfulMessage: 'Coord cannot decide',
  }, coord.tok, 403);
  await call('hiring/applications/decide', {
    applicationId: app1.id, nextStatus: 'SHORTLISTED', expectedVersion: reopened1.version,
    respectfulMessage: 'Inbox delegate cannot decide',
  }, inboxDel.tok, 403);

  // 4. CONCURRENT RACE: shortlist (owner1) vs rejection (reviewer2) from TWO permitted reviewers!
  // First HTTP-level concurrent race on app1:
  const baseUrl = await app.getUrl();
  const raceHttp = await Promise.all([
    fetch(`${baseUrl}/api/v1/hiring/applications/decide`, {
      method: 'POST',
      headers: { authorization: `Bearer ${owner1.tok}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        applicationId: app1.id, expectedVersion: reopened1.version,
        nextStatus: 'SHORTLISTED', reason: 'STRONG_NIGHT_REEL',
        respectfulMessage: 'We would love to shortlist you for an interview.',
      }),
    }).then(async r => ({ who: 'owner1', status: r.status, body: await r.json() })),
    fetch(`${baseUrl}/api/v1/hiring/applications/decide`, {
      method: 'POST',
      headers: { authorization: `Bearer ${reviewer2.tok}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        applicationId: app1.id, expectedVersion: reopened1.version,
        nextStatus: 'REJECTED', reason: 'SCHEDULE_MISMATCH',
        respectfulMessage: 'Thank you for sharing your reel; we cannot match your dates.',
      }),
    }).then(async r => ({ who: 'reviewer2', status: r.status, body: await r.json() })),
  ]);
  assert.deepEqual(raceHttp.map(r => r.status).sort(), [200, 409]);
  const winnerHttp = raceHttp.find(r => r.status === 200);
  const loserHttp = raceHttp.find(r => r.status === 409);
  assert.equal(loserHttp.body.error, 'VERSION_CONFLICT');
  assert.ok(loserHttp.body.currentDecision, 'Loser must immediately see currentDecision');
  assert.equal(loserHttp.body.currentDecision.status, winnerHttp.body.status);
  assert.equal(loserHttp.body.currentDecision.version, winnerHttp.body.version);
  assert.equal(loserHttp.body.currentDecision.reason, winnerHttp.body.decisionReason);
  assert.equal(loserHttp.body.currentDecision.actorId, winnerHttp.body.decidedBy);

  // Second raw two-independent-PG-client concurrent race on app2 (holding row lock barrier!)
  const dbRaceApp = app2;
  const cA = await db.authPool.connect();
  const cB = await db.authPool.connect();
  try {
    await cA.query('BEGIN');
    await cA.query("SELECT set_config('manfund.bearer_hash',$1,true)", [sha256(owner1.tok).toString('hex')]);
    await cA.query("SELECT set_config('manfund.account_id',$1,true)", [owner1.id]);

    await cB.query('BEGIN');
    await cB.query("SELECT set_config('manfund.bearer_hash',$1,true)", [sha256(reviewer2.tok).toString('hex')]);
    await cB.query("SELECT set_config('manfund.account_id',$1,true)", [reviewer2.id]);

    // cA acquires FOR UPDATE and decides SHORTLISTED
    const resA = await cA.query(
      "SELECT mf_hiring.decide_application($1::uuid, 'SHORTLISTED', $2, 'Strong cinematography reel.', NULL, NULL, 'PANEL_SHORTLIST', false) AS app",
      [dbRaceApp.id, dbRaceApp.version],
    );
    // Start cB concurrently while cA holds the row lock
    const pB = cB.query(
      "SELECT mf_hiring.decide_application($1::uuid, 'REJECTED', $2, 'Thank you, moving forward with another schedule.', NULL, NULL, 'BUDGET_FIT', false) AS app",
      [dbRaceApp.id, dbRaceApp.version],
    );
    await new Promise(r => setTimeout(r, 150));
    await cA.query('COMMIT');
    await assert.rejects(pB, err => err.code === '23P01' && /VERSION_CONFLICT/.test(err.message));
    await cB.query('ROLLBACK');
    assert.equal(resA.rows[0].app.status, 'SHORTLISTED');
    assert.equal(resA.rows[0].app.version, dbRaceApp.version + 1);
  } finally {
    cA.release();
    cB.release();
  }

  // Verify decision, reason, actor and version persisted with notification_inbox.metadata & outbox_event & immutable ledger
  const cand1Notifs = await call('hiring/notifications', null, cand1.tok, 200);
  const winNotif = cand1Notifs.inbox.find(n => n.resourceRef === app1.id && n.eventType === 'APPLICATION_STATUS' && n.metadata?.version === winnerHttp.body.version);
  assert.ok(winNotif, 'Candidate must receive notification with decision metadata');
  assert.equal(winNotif.metadata.decision, winnerHttp.body.status);
  assert.equal(winNotif.metadata.reason, winnerHttp.body.decisionReason);
  assert.equal(winNotif.metadata.actorId, winnerHttp.body.decidedBy);
  assert.equal(winNotif.metadata.version, winnerHttp.body.version);
  assert.ok(winNotif.metadata.respectfulMessage.length >= 5);

  // Also verify outbox_event carries decisionMetadata without raw email PII & ledger rejects UPDATE/DELETE
  const auditCheck = await db.authPool.connect();
  try {
    await auditCheck.query('BEGIN');
    await auditCheck.query("SELECT set_config('manfund.account_id',$1,true)", [cand1.id]);
    const evRows = (await auditCheck.query(
      'SELECT previous_status, decision_status, reason, actor_id, version, is_reconsideration FROM mf_hiring.application_decision_event WHERE application_id=$1 ORDER BY version',
      [app1.id],
    )).rows;
    assert.equal(evRows.length, 2);
    assert.equal(evRows[0].is_reconsideration, true);
    assert.equal(evRows[0].decision_status, 'UNDER_REVIEW');
    assert.equal(evRows[1].decision_status, winnerHttp.body.status);
    assert.equal(evRows[1].actor_id, winnerHttp.body.decidedBy);
    await assert.rejects(
      auditCheck.query("UPDATE mf_hiring.application_decision_event SET reason='tampered' WHERE application_id=$1", [app1.id]),
      { code: '42501' },
    );
  } finally {
    await auditCheck.query('ROLLBACK');
    auditCheck.release();
  }
  const outboxJson = await runAdminSql(
    `SELECT payload::text FROM mf_platform.outbox_event WHERE event_id='email:app-decide:${app1.id}:v${winnerHttp.body.version}';`,
  );
  assert.match(outboxJson, /decisionMetadata/);
  assert.doesNotMatch(outboxJson, /cand1\.j13@example\.invalid/);

  // Ensure app1 is SHORTLISTED for interview tests (if reviewer2 won with REJECTED, reconsider preserving app1.id!)
  let app1Ready = winnerHttp.body;
  if (app1Ready.status === 'REJECTED') {
    const rec = await call('hiring/applications/decide', {
      applicationId: app1.id, expectedVersion: app1Ready.version,
      nextStatus: 'UNDER_REVIEW', reconsider: true, reason: 'SECOND_PANEL_REVIEW',
      respectfulMessage: 'Reopened by panel lead for interview consideration.',
    }, owner1.tok, 200);
    assert.equal(rec.id, app1.id);
    app1Ready = await call('hiring/applications/decide', {
      applicationId: app1.id, expectedVersion: rec.version,
      nextStatus: 'SHORTLISTED', reason: 'SHORTLISTED_AFTER_RECONSIDER',
      respectfulMessage: 'Pleased to move forward with an interview.',
    }, owner1.tok, 200);
    assert.equal(app1Ready.id, app1.id);
  }

  // 5. Interviews: invalid timezone, DST/UTC midnight boundary, effectivePlanVersion, overlap, cancel & reschedule
  // Invalid timezone rejected
  await call('hiring/interviews/schedule', {
    applicationId: app1.id, roundNumber: 1, title: 'Portfolio Screen',
    timezone: 'Mars/Olympus', scheduledAt: new Date(Date.now() + 2 * 86400_000).toISOString(),
  }, owner1.tok, 400);

  // Grandfathered v1 blocks scheduling v2-only round 2 BEFORE migration
  await call('hiring/interviews/schedule', {
    applicationId: app1.id, roundNumber: 2, title: 'Director Panel',
    scheduledAt: new Date(Date.now() + 3 * 86400_000).toISOString(),
  }, owner1.tok, 409);

  // Schedule round 1 on app1 -> records effectivePlanVersion = 1, planAgreementRevision = 1
  const slotStart = new Date();
  slotStart.setUTCDate(slotStart.getUTCDate() + 5);
  slotStart.setUTCHours(6, 0, 0, 0);
  const r1 = await call('hiring/interviews/schedule', {
    applicationId: app1.id, roundNumber: 1, title: 'Portfolio Screen',
    scheduledAt: slotStart.toISOString(), durationMinutes: 30, timezone: 'Asia/Kolkata',
    meetingUrl: 'https://meet.google.com/j13-syn-room',
  }, owner1.tok, 201);
  assert.equal(r1.effectivePlanVersion, 1);
  assert.equal(r1.planAgreementRevision, 1);
  assert.equal(r1.timezone, 'Asia/Kolkata');

  // Overlapping interviewer across app2 (same host owner1) -> 409 INTERVIEW_SLOT_CONFLICT
  await call('hiring/interviews/schedule', {
    applicationId: app2.id, roundNumber: 1, title: 'Portfolio Screen',
    scheduledAt: new Date(slotStart.getTime() + 15 * 60_000).toISOString(), durationMinutes: 30,
    coordinatorId: owner1.id, timezone: 'UTC',
  }, owner1.tok, 409);

  // Back-to-back non-overlapping slot [) boundary -> 201
  const r2 = await call('hiring/interviews/schedule', {
    applicationId: app2.id, roundNumber: 1, title: 'Portfolio Screen',
    scheduledAt: new Date(slotStart.getTime() + 30 * 60_000).toISOString(), durationMinutes: 30,
    coordinatorId: owner1.id, timezone: 'UTC',
  }, owner1.tok, 201);
  assert.equal(r2.effectivePlanVersion, 1);

  // Reschedule r1 preserves BOTH app1.id AND r1.id, validates timezone, updates timezone
  await call('hiring/interviews/reschedule', {
    roundId: r1.id, planVersion: r1.planVersion,
    scheduledAt: new Date(slotStart.getTime() + 90 * 60_000).toISOString(),
    timezone: 'Invalid/Zone',
  }, owner1.tok, 400);
  const r1Moved = await call('hiring/interviews/reschedule', {
    roundId: r1.id, planVersion: r1.planVersion,
    scheduledAt: new Date(slotStart.getTime() + 90 * 60_000).toISOString(),
    timezone: 'America/New_York',
  }, owner1.tok, 200);
  assert.equal(r1Moved.id, r1.id);
  assert.equal(r1Moved.applicationId, app1.id);
  assert.equal(r1Moved.timezone, 'America/New_York');
  assert.equal(r1Moved.planVersion, 2);
  assert.equal(r1Moved.effectivePlanVersion, 1);

  // Cancel r2 frees its slot so r1 can reschedule right onto r2's freed time!
  const r2Cancelled = await call('hiring/interviews/cancel', { roundId: r2.id, planVersion: r2.planVersion }, owner1.tok, 200);
  assert.equal(r2Cancelled.status, 'CANCELLED');
  const r1Rebooked = await call('hiring/interviews/reschedule', {
    roundId: r1.id, planVersion: r1Moved.planVersion,
    scheduledAt: new Date(slotStart.getTime() + 30 * 60_000).toISOString(),
  }, owner1.tok, 200);
  assert.equal(r1Rebooked.id, r1.id);

  // Explicitly migrate app1 from v1 -> v2 with notice -> records effectivePlanVersion = 2 on round 2!
  await call('hiring/plans/migrate', {
    applicationId: app1.id, expectedRevision: 1, planVersion: 2, notice: 'Adding Director Panel round per hiring review.',
  }, owner1.tok, 200);
  const r1Round2 = await call('hiring/interviews/schedule', {
    applicationId: app1.id, roundNumber: 2, title: 'Director Panel',
    scheduledAt: new Date(slotStart.getTime() + 180 * 60_000).toISOString(), durationMinutes: 30,
  }, coord.tok, 201);
  assert.equal(r1Round2.effectivePlanVersion, 2);
  assert.equal(r1Round2.planAgreementRevision, 2);

  // 6. Revoked delegation while inbox is open (INBOX_RESPONDER & DECISION_REVIEWER)
  const msg1 = await call('hiring/messages/send', { applicationId: app1.id, body: 'Question about shoot schedule.' }, cand1.tok, 201);
  assert.ok(msg1.id);
  const openThread = await call(`hiring/messages?applicationId=${app1.id}`, null, inboxDel.tok, 200);
  assert.equal(openThread.messages.length, 1);
  await call('hiring/messages/send', { applicationId: app1.id, body: 'Happy to share dates.' }, inboxDel.tok, 201);

  const inboxNotifId = (await call('hiring/notifications', null, inboxDel.tok, 200))
    .inbox.find(n => n.title.startsWith('Assigned as inbox responder')).id;
  await call(`hiring/notifications/open?notificationId=${inboxNotifId}`, null, inboxDel.tok, 200);

  // Revoke inbox delegate WHILE inbox is open -> EVERY subsequent read/send/read-receipt/open fails immediately!
  await call('hiring/delegates/revoke', { delegateGrantId: inboxGrant.id }, owner1.tok, 200);
  await call(`hiring/messages?applicationId=${app1.id}`, null, inboxDel.tok, 403);
  await call('hiring/messages/send', { applicationId: app1.id, body: 'Post-revoke send' }, inboxDel.tok, 403);
  await call('hiring/messages/read', { applicationId: app1.id }, inboxDel.tok, 403);
  const revOpen = await call(`hiring/notifications/open?notificationId=${inboxNotifId}`, null, inboxDel.tok, 403);
  assert.equal(revOpen.error, 'DELEGATE_REVOKED');

  // Revoke DECISION_REVIEWER -> immediately loses access to app, consent grant, email, assignment notification, and decide!
  const revNotifId = (await call('hiring/notifications', null, reviewer2.tok, 200))
    .inbox.find(n => n.title.startsWith('Assigned as decision reviewer')).id;
  await call(`hiring/notifications/open?notificationId=${revNotifId}`, null, reviewer2.tok, 200);
  await call('hiring/delegates/revoke', { delegateGrantId: revGrant.id }, owner1.tok, 200);
  assert.equal((await call('hiring/applications', null, reviewer2.tok, 200)).applications.length, 0);
  assert.equal((await call(`hiring/notifications/open?notificationId=${revNotifId}`, null, reviewer2.tok, 403)).error, 'DELEGATE_REVOKED');
  await call('hiring/applications/decide', {
    applicationId: app1.id, expectedVersion: app1Ready.version, nextStatus: 'REJECTED', respectfulMessage: 'Revoked reviewer attempt',
  }, reviewer2.tok, 404);

  // 7. Cross-interviewer overlap prevention (same candidate with two DIFFERENT interviewers),
  // automatic cancellation on withdrawal/rejection freeing slots, and reconsideration conflict on superseded apps.
  const opp2Task = await call('opportunities/assessments/tasks', {
    opportunityId: opp2.id, craftId: 'cinematographer', title: 'Exterior Study', durationMinutes: 15,
  }, owner2.tok, 201);
  await call('opportunities/assessments/attempt', { taskId: opp2Task.id, submissionSummary: 'Cand1 opp2 study' }, cand1.tok, 201);
  const crossApp = await call('hiring/applications/submit', {
    opportunityId: opp2.id, qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW', coverNote: 'Cross project overlap test', contactConsentEmail: true,
  }, cand1.tok, 201);
  const crossShortlisted = await call('hiring/applications/decide', {
    applicationId: crossApp.id, expectedVersion: crossApp.version, nextStatus: 'SHORTLISTED',
    respectfulMessage: 'Shortlisted on project 2.',
  }, owner2.tok, 200);
  // Same candidate (cand1) overlapping with TWO DIFFERENT interviewers (owner1 on r1Rebooked vs owner2 on crossApp) -> 409 INTERVIEW_SLOT_CONFLICT!
  const crossOverlap = await call('hiring/interviews/schedule', {
    applicationId: crossApp.id, roundNumber: 1, title: 'Other Interviewer Panel',
    scheduledAt: new Date(r1Rebooked.scheduledAt).toISOString(), durationMinutes: 30, coordinatorId: owner2.id,
  }, owner2.tok, 409);
  assert.equal(crossOverlap.error, 'INTERVIEW_SLOT_CONFLICT');
  // Book crossApp at a non-overlapping slot, then WITHDRAW crossApp -> open round auto-cancels, frees slot, and reschedule returns 409 APPLICATION_CLOSED!
  const crossSlot = new Date(slotStart.getTime() + 360 * 60_000).toISOString();
  const crossRound = await call('hiring/interviews/schedule', {
    applicationId: crossApp.id, roundNumber: 1, title: 'Other Interviewer Panel',
    scheduledAt: crossSlot, durationMinutes: 30, coordinatorId: owner2.id,
  }, owner2.tok, 201);
  assert.equal(crossShortlisted.id, crossApp.id);
  await call('hiring/applications/withdraw', { applicationId: crossApp.id }, cand1.tok, 200);
  const crossRoundAfter = (await call(`hiring/interviews?applicationId=${crossApp.id}`, null, owner2.tok, 200)).rounds[0];
  assert.equal(crossRoundAfter.status, 'CANCELLED');
  const closedResched = await call('hiring/interviews/reschedule', {
    roundId: crossRound.id, planVersion: crossRoundAfter.planVersion,
    scheduledAt: new Date(slotStart.getTime() + 420 * 60_000).toISOString(),
  }, owner2.tok, 409);
  assert.equal(closedResched.error, 'APPLICATION_CLOSED');
  // Audit trail recorded automatic cancellation revision on withdrawal
  const crossRevs = (await call(`hiring/interviews/revisions?roundId=${crossRound.id}`, null, owner2.tok, 200)).revisions;
  assert.equal(crossRevs.at(-1).snapshot.status, 'CANCELLED');
  assert.equal(crossRevs.at(-1).snapshot.reason, 'APPLICATION_WITHDRAWN');
  // Freed slot can immediately be booked by another candidate (r2 was cancelled; book fresh round 2 on app2 or re-use slot via cand1? r1Rebooked is still active on app1!).
  // Also test REJECTED auto-cancels open rounds on a new app2-style flow? Check crossRound slot is free by rescheduling r1Rebooked onto crossSlot!
  const r1IntoFreed = await call('hiring/interviews/reschedule', {
    roundId: r1Rebooked.id, planVersion: r1Rebooked.planVersion,
    scheduledAt: crossSlot,
  }, owner1.tok, 200);
  assert.equal(r1IntoFreed.id, r1Rebooked.id);
  // Now REJECT app1 -> r1IntoFreed MUST auto-cancel with reason APPLICATION_REJECTED!
  const app1Cur = (await call('hiring/applications', null, owner1.tok, 200)).applications.find(a => a.id === app1.id);
  await call('hiring/applications/decide', {
    applicationId: app1.id, expectedVersion: app1Cur.version, nextStatus: 'REJECTED',
    reason: 'ROLE_FILLED', respectfulMessage: 'Thank you for interviewing; we selected another candidate.',
  }, owner1.tok, 200);
  const r1AfterRej = (await call(`hiring/interviews?applicationId=${app1.id}`, null, owner1.tok, 200)).rounds.find(r => r.id === r1Rebooked.id);
  assert.equal(r1AfterRej.status, 'CANCELLED');
  const r1RejRevs = (await call(`hiring/interviews/revisions?roundId=${r1Rebooked.id}`, null, owner1.tok, 200)).revisions;
  assert.equal(r1RejRevs.at(-1).snapshot.reason, 'APPLICATION_REJECTED');

  const cand2W = await call('hiring/applications/withdraw', { applicationId: app2.id }, cand2.tok, 200);
  await call('hiring/applications/submit', {
    opportunityId: opp1.id, qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW', coverNote: 'Brand new active submission',
  }, cand2.tok, 201);
  const dupRec = await call('hiring/applications/decide', {
    applicationId: app2.id, expectedVersion: cand2W.version,
    nextStatus: 'UNDER_REVIEW', reconsider: true, reason: 'TRY_REOPEN_OLD',
    respectfulMessage: 'Trying to reopen superseded application.',
  }, owner1.tok, 409);
  assert.equal(dupRec.error, 'ACTIVE_APPLICATION_EXISTS');

  // 8. Check DB-level expiry of data_sharing_consent hides email even if legacy boolean is stale-true,
  // AND legacy re-grant replaces expired unrevoked row so owner sees email again!
  await runAdminSql(`
    BEGIN;
    INSERT INTO mf_hiring.data_sharing_consent(id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at)
    VALUES (gen_random_uuid(), '${app1.id}', '${cand1.id}', '${owner1.id}', '${proj1.id}', 'INTERVIEW_COORDINATION', 'EMAIL', now() - interval '2 hours', now() - interval '1 minute');
    ALTER TABLE mf_hiring.application DISABLE TRIGGER application_update_guard;
    UPDATE mf_hiring.application SET contact_consent_email = true WHERE id = '${app1.id}';
    ALTER TABLE mf_hiring.application ENABLE TRIGGER application_update_guard;
    COMMIT;
  `);
  const afterExp = (await call('hiring/applications', null, owner1.tok, 200)).applications.find(a => a.id === app1.id);
  assert.equal(afterExp.applicantEmail, undefined);
  const regranted = await call('hiring/applications/consent', {
    applicationId: app1.id, contactConsentEmail: true, contactConsentPhone: false,
  }, cand1.tok, 200);
  assert.equal(regranted.contactConsentEmail, true);
  assert.equal((await call('hiring/applications', null, owner1.tok, 200)).applications.find(a => a.id === app1.id).applicantEmail, cand1.email);

  // 9. Concurrent consent revoke racing list_my_applications read on two independent PG connections
  const rClient = await db.authPool.connect();
  const wClient = await db.authPool.connect();
  try {
    await wClient.query('BEGIN');
    await wClient.query("SELECT set_config('manfund.account_id',$1,true)", [cand1.id]);
    await wClient.query(
      "UPDATE mf_hiring.data_sharing_consent SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='RACE_REVOKE' WHERE application_id=$1 AND recipient_id=$3 AND category='EMAIL' AND revoked_at IS NULL",
      [app1.id, cand1.id, owner1.id],
    );
    // Before wClient commits, MVCC read on rClient is consistent (does not deadlock)
    await rClient.query('BEGIN');
    await rClient.query("SELECT set_config('manfund.bearer_hash',$1,true)", [sha256(owner1.tok).toString('hex')]);
    await rClient.query("SELECT set_config('manfund.account_id',$1,true)", [owner1.id]);
    const preCommitRes = await rClient.query('SELECT mf_hiring.list_my_applications($1) AS apps', [sha256(owner1.tok)]);
    await rClient.query('COMMIT');
    assert.equal(preCommitRes.rows[0].apps.find(a => a.id === app1.id).applicant_email, cand1.email);

    await wClient.query('COMMIT');
    // Immediately after wClient commits, rClient MUST see null applicant_email
    await rClient.query('BEGIN');
    await rClient.query("SELECT set_config('manfund.bearer_hash',$1,true)", [sha256(owner1.tok).toString('hex')]);
    await rClient.query("SELECT set_config('manfund.account_id',$1,true)", [owner1.id]);
    const postCommitRes = await rClient.query('SELECT mf_hiring.list_my_applications($1) AS apps', [sha256(owner1.tok)]);
    await rClient.query('COMMIT');
    assert.equal(postCommitRes.rows[0].apps.find(a => a.id === app1.id).applicant_email, null);
  } finally {
    rClient.release();
    wClient.release();
  }
});
