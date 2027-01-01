import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('J12 P0 publication, proof, eligibility re-evaluation, and post-revocation privacy across 5 identities and 2 projects', async t => {
  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const runSql = async sqlText => {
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
    const json = await res.json().catch(() => ({}));
    if (expected !== undefined) {
      assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    }
    return { status: res.status, json };
  };

  const registerBasic = async (subject, email, { verifyPhone = true, ageEligible = true } = {}) => {
    const reg = await call('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject,
      email,
    }, null, 201);
    const tok = reg.json.session.token;
    await call('auth/email/verify', { token: reg.json.challenge.token }, tok, 200);
    if (verifyPhone) {
      const otp = await call('auth/otp/issue', { phone: '+910000000042', purpose: 'REGISTRATION' }, tok, 201);
      await call('auth/otp/verify', { code: otp.json.code, purpose: 'REGISTRATION' }, tok, 200);
    }
    if (ageEligible) {
      await call('auth/consent', {
        isAdultConfirmed: true,
        ageYears: 28,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      }, tok, 200);
    }
    return { id: reg.json.account.accountId, tok, email };
  };

  const setupProfile = async (acct, handle, stageName) => {
    await call('profile/handles/reserve', { handle }, acct.tok, 201);
    await call('profile/create', { stageName, bio: `Synthetic bio for ${stageName}` }, acct.tok, 201);
    return acct;
  };

  // 5 distinct synthetic identities + 1 incomplete account for contact/eligibility independence
  const owner = await setupProfile(await registerBasic('j12-owner', 'owner.j12@example.invalid'), 'j12owner', 'Verified Owner');
  const candidate = await setupProfile(await registerBasic('j12-cand', 'cand.j12@example.invalid'), 'j12cand', 'Candidate Creator');
  const reviewer = await setupProfile(await registerBasic('j12-rev', 'rev.j12@example.invalid'), 'j12rev', 'Independent Reviewer');
  const delegate = await setupProfile(await registerBasic('j12-del', 'del.j12@example.invalid'), 'j12del', 'Authorized Delegate');
  const unrelated = await setupProfile(await registerBasic('j12-unrel', 'unrel.j12@example.invalid'), 'j12unrel', 'Unrelated Global Admin');
  const incomplete = await registerBasic('j12-inc', 'inc.j12@example.invalid', { verifyPhone: false, ageEligible: false });

  // 1. Contacts & eligibility verified independently from professional proof
  await call('opportunities/projects', { title: 'Blocked', format: 'short', region: 'Hyderabad', primaryLanguage: 'telugu' }, incomplete.tok, 403);
  const selfCred = await call('profile/credential', { title: 'Self-reported film award' }, candidate.tok, 201);
  assert.equal(selfCred.json.establishes_identity, false);

  // Provision independent reviewer (opportunities + governance + MFA),
  // owner (ALSO grant opportunities capability to prove non-self check still blocks!),
  // unrelated (governance global admin title ONLY, NO officer_grant and NO opportunities cap!).
  await runSql(`
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at) VALUES
      ('${reviewer.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour'),
      ('${reviewer.id}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
      ('${owner.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour'),
      ('${unrelated.id}', 'governance', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
      SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
      FROM mf_identity.session
      WHERE account_id IN ('${reviewer.id}', '${owner.id}', '${unrelated.id}') AND revoked_at IS NULL;
    INSERT INTO mf_identity.review_case(id, sensitivity, subject_id, trace_id)
      VALUES ('j12-id-case-1', 'HIGH', '${candidate.id}', 'trace-j12-id');
  `);

  // Candidate has verified contacts & age, public profile works, zero professional proof yet.
  const candPublic0 = await call('profile/public?handle=j12cand', null, null, 200);
  assert.equal(candPublic0.json.portfolioCount, 0);

  // 2. Publish verified opportunity on Project A BEFORE Vault creation
  const projA = (await call('opportunities/projects', {
    title: 'Project A Monsoon',
    format: 'short',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
  }, owner.tok, 201)).json;
  assert.equal(projA.requiresVault, false);
  assert.equal(projA.evidenceStatus, 'PENDING');

  // 4a. Owner CANNOT independently approve their own submission even with opportunities capability + MFA!
  await call('opportunities/admin/review', {
    action: 'APPROVE_PROJECT',
    projectId: projA.id,
    expectedVersion: projA.version,
    evidenceRef: 'self-approved',
  }, owner.tok, 403);

  // 4b. Global admin title (governance capability, NO opportunities cap & NO officer_grant) cannot approve projects or read review_case evidence!
  await call('opportunities/admin/review', {
    action: 'APPROVE_PROJECT',
    projectId: projA.id,
    expectedVersion: projA.version,
    evidenceRef: 'global-admin-bypass',
  }, unrelated.tok, 403);
  {
    const client = await db.authPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('manfund.account_id', $1, true)", [unrelated.id]);
      const evRows = await client.query("SELECT * FROM mf_identity.review_case WHERE id = 'j12-id-case-1'");
      assert.equal(evRows.rows.length, 0, 'Global admin title must NOT imply evidence access');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  // Approve Project A via independent reviewer and publish Opp A with ZERO Vault!
  const subA = (await call('opportunities/projects', {
    projectId: projA.id,
    action: 'SUBMIT',
    expectedVersion: projA.version,
    note: 'Submitting Project A proof',
  }, owner.tok, 200)).json;
  assert.equal(subA.evidenceStatus, 'SUBMITTED');
  await call('opportunities/admin/review', {
    action: 'APPROVE_PROJECT',
    projectId: projA.id,
    expectedVersion: subA.version,
    evidenceRef: 'ev-proj-a-verified',
  }, reviewer.tok, 200);

  const oppA = (await call('opportunities/create', {
    projectId: projA.id,
    craftId: 'cinematographer',
    title: 'Project A Cinematographer',
    duties: 'Night exteriors.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 3000,
    amountMax: 5000,
    payBasis: 'DAY',
  }, owner.tok, 201)).json;
  await call('opportunities/transition', { opportunityId: oppA.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner.tok, 200);
  const pubA = (await call('opportunities/transition', { opportunityId: oppA.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner.tok, 200)).json;
  assert.equal(pubA.status, 'PUBLISHED');

  // Prove ZERO Studio Vault exists for Project A when Opp A is published!
  const vaultsBefore = (await call('hiring/vault', null, owner.tok, 200)).json.vaults;
  assert.equal(vaultsBefore.filter(v => v.projectId === projA.id).length, 0);

  // 3. Project B full verification state lifecycle: PENDING -> SUBMITTED -> CORRECTION -> SUBMITTED -> REJECTED -> APPEAL -> APPROVED
  const projB = (await call('opportunities/projects', {
    title: 'Project B Harbor',
    format: 'film',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
  }, owner.tok, 201)).json;
  const bSub1 = (await call('opportunities/projects', {
    projectId: projB.id, action: 'SUBMIT', expectedVersion: projB.version, note: 'Initial submission for B',
  }, owner.tok, 200)).json;
  assert.equal(bSub1.evidenceStatus, 'SUBMITTED');

  // Reviewer requests correction without note -> 400; with note -> CORRECTION
  await call('opportunities/admin/review', {
    action: 'REQUEST_CORRECTION', projectId: projB.id, expectedVersion: bSub1.version, note: 'no',
  }, reviewer.tok, 400);
  const bCorr = (await call('opportunities/admin/review', {
    action: 'REQUEST_CORRECTION', projectId: projB.id, expectedVersion: bSub1.version, note: 'Clarify producer credit line.',
  }, reviewer.tok, 200)).json;
  assert.equal(bCorr.evidenceStatus, 'CORRECTION');

  // Unrelated account cannot resubmit Project B
  await call('opportunities/projects', {
    projectId: projB.id, action: 'SUBMIT', expectedVersion: bCorr.version, note: 'Hijack attempt',
  }, unrelated.tok, 403);

  const bSub2 = (await call('opportunities/projects', {
    projectId: projB.id, action: 'SUBMIT', expectedVersion: bCorr.version, note: 'Updated producer credit line.',
  }, owner.tok, 200)).json;
  assert.equal(bSub2.evidenceStatus, 'SUBMITTED');

  const bRej = (await call('opportunities/admin/review', {
    action: 'REJECT_PROJECT', projectId: projB.id, expectedVersion: bSub2.version, note: 'Still missing signed call sheet.',
  }, reviewer.tok, 200)).json;
  assert.equal(bRej.evidenceStatus, 'REJECTED');

  // Appeal requires reason >= 5 chars
  await call('opportunities/projects', {
    projectId: projB.id, action: 'APPEAL', expectedVersion: bRej.version, note: 'bad',
  }, owner.tok, 400);
  const bAppeal = (await call('opportunities/projects', {
    projectId: projB.id, action: 'APPEAL', expectedVersion: bRej.version, note: 'Attaching countersigned production call sheet.',
  }, owner.tok, 200)).json;
  assert.equal(bAppeal.evidenceStatus, 'APPEAL');

  const bApproved = (await call('opportunities/admin/review', {
    action: 'APPROVE_PROJECT', projectId: projB.id, expectedVersion: bAppeal.version, evidenceRef: 'ev-proj-b-appeal-ok',
  }, reviewer.tok, 200)).json;
  assert.equal(bApproved.evidenceStatus, 'APPROVED');

  const oppB = (await call('opportunities/create', {
    projectId: projB.id,
    craftId: 'editor',
    title: 'Project B Lead Editor',
    duties: 'Assembly and fine cut.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 2500,
    amountMax: 4000,
    payBasis: 'DAY',
  }, owner.tok, 201)).json;
  await call('opportunities/transition', { opportunityId: oppB.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner.tok, 200);
  await call('opportunities/transition', { opportunityId: oppB.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner.tok, 200);

  // 5a. Candidate without identity qualification cannot submit application even with verified contacts!
  const item1 = randomUUID();
  const item2 = randomUUID();
  const qualId = randomUUID();
  const qualEditor = randomUUID();
  const qualSound = randomUUID();
  await runSql(`
    INSERT INTO mf_profile.portfolio_item(id, account_id, title, rights_declared, scan_status, preview_allowed) VALUES
      ('${item1}', '${candidate.id}', 'Flagged Clip', true, 'FLAGGED', false),
      ('${item2}', '${candidate.id}', 'Clean Clip', true, 'CLEAN', true);
  `);
  await call('hiring/applications/submit', {
    opportunityId: oppA.id, qualifyingBasis: 'CLEARED_PORTFOLIO', coverNote: 'No identity proof yet',
  }, candidate.tok, 403);

  // Grant verified identity (independent from professional proof!) + unrelated sound assessment
  await runSql(`
    INSERT INTO mf_hiring.qualification(id, account_id, kind, craft_id, title, status, valid_until) VALUES
      ('${qualId}', '${candidate.id}', 'IDENTITY', NULL, 'Gov Photo ID', 'VERIFIED', now() + interval '30 days'),
      ('${qualSound}', '${candidate.id}', 'ASSESSMENT', 'sound', 'Sound Pass', 'VERIFIED', now() + interval '30 days');
  `);

  // 5b. Provisional pending expert review preserves entry and timestamp
  const taskA = (await call('opportunities/assessments/tasks', {
    opportunityId: oppA.id,
    craftId: 'cinematographer',
    title: 'Camera test reel brief',
    durationMinutes: 60,
    paid: false,
    productionUseDisallowed: true,
  }, owner.tok, 201)).json;
  await call('opportunities/assessments/attempt', {
    taskId: taskA.id,
    submissionSummary: 'Submitted camera blocking storyboard and lighting plot.',
  }, candidate.tok, 201);

  const provApp = (await call('hiring/applications/submit', {
    opportunityId: oppA.id,
    qualifyingBasis: 'PROVISIONAL_PENDING_REVIEW',
    coverNote: 'Provisional entry while expert review is pending.',
    contactConsentEmail: true,
    contactConsentPhone: true,
  }, candidate.tok, 201)).json;
  assert.equal(provApp.qualifyingBasis, 'PROVISIONAL_PENDING_REVIEW');
  assert.ok(provApp.submittedAt, 'Provisional entry must preserve submittedAt timestamp');
  const savedSubmittedAt = provApp.submittedAt;

  await call('hiring/applications/decide', {
    applicationId: provApp.id, nextStatus: 'SHORTLISTED', expectedVersion: 1, respectfulMessage: 'Shortlisted pending review.',
  }, owner.tok, 200);
  await call('hiring/vault/create', { projectId: projA.id }, owner.tok, 201);
  const provDraft = (await call('engagements/offers/draft', {
    applicationId: provApp.id,
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amount: 3500,
    payBasis: 'DAY',
    dutiesSummary: 'Shoot night exteriors',
    termsText: 'Synthetic offer terms for provisional test.',
  }, owner.tok, 201)).json;
  // Unrelated craft ('sound') assessment MUST NOT resolve provisional 'cinematographer' application!
  const provIssueErr = await call('engagements/offers/issue', {
    offerId: provDraft.offer.id,
    expectedVersion: 1,
    localDeadline: '2028-01-15T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
  }, owner.tok, 409);
  assert.equal(provIssueErr.json.error, 'PROVISIONAL_CANDIDATE_UNRESOLVED');

  // Verify provisional timestamp stayed preserved across decision & failed issue attempt
  const appsCheck = (await call('hiring/applications', null, candidate.tok, 200)).json.applications;
  assert.equal(appsCheck.find(a => a.id === provApp.id)?.submittedAt, savedSubmittedAt);

  // 5c. Ordinary eligibility: item1 FLAGGED while item2 CLEAN remains valid!
  const candPublic1 = (await call('profile/public?handle=j12cand', null, null, 200)).json;
  assert.equal(candPublic1.portfolioCount, 1, 'Only clean item2 should appear on public profile');
  const appB = (await call('hiring/applications/submit', {
    opportunityId: oppB.id,
    qualifyingBasis: 'CLEARED_PORTFOLIO',
    coverNote: 'Clean item2 supports ordinary eligibility even while item1 is flagged.',
  }, candidate.tok, 201)).json;
  await call('hiring/applications/decide', {
    applicationId: appB.id, nextStatus: 'SHORTLISTED', expectedVersion: 1, respectfulMessage: 'Great reel.',
  }, owner.tok, 200);
  await call('hiring/vault/create', { projectId: projB.id }, owner.tok, 201);
  const draftB = (await call('engagements/offers/draft', {
    applicationId: appB.id,
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amount: 3200,
    payBasis: 'DAY',
    dutiesSummary: 'Edit feature cut',
    termsText: 'Synthetic offer terms for re-evaluation test.',
  }, owner.tok, 201)).json;

  // Now flag item2 as well -> ZERO valid basis remains -> offer issue MUST fail closed!
  await runSql(`UPDATE mf_profile.portfolio_item SET scan_status = 'FLAGGED', preview_allowed = false WHERE id = '${item2}';`);
  const revokedErr = await call('engagements/offers/issue', {
    offerId: draftB.offer.id,
    expectedVersion: 1,
    localDeadline: '2028-01-15T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
  }, owner.tok, 409);
  assert.equal(revokedErr.json.error, 'CANDIDATE_ELIGIBILITY_REVOKED');

  // Public profile count immediately drops to 0 after item2 is flagged!
  const candPublic2 = (await call('profile/public?handle=j12cand', null, null, 200)).json;
  assert.equal(candPublic2.portfolioCount, 0);

  // Add qualifying editor ASSESSMENT while BOTH portfolio items remain FLAGGED -> offer issue SUCCEEDS!
  await runSql(`
    INSERT INTO mf_hiring.qualification(id, account_id, kind, craft_id, title, status, valid_until)
    VALUES ('${qualEditor}', '${candidate.id}', 'ASSESSMENT', 'editor', 'Editor Pass', 'VERIFIED', now() + interval '30 days');
  `);
  const issuedB = await call('engagements/offers/issue', {
    offerId: draftB.offer.id,
    expectedVersion: 1,
    localDeadline: '2028-01-15T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
  }, owner.tok, 200);
  assert.equal(issuedB.json.offer.status, 'ISSUED');

  // Candidate MUST be able to open their own offer notification!
  const candNotifs = (await call('hiring/notifications', null, candidate.tok, 200)).json.inbox;
  const offerNotif = candNotifs.find(n => (n.title || '').startsWith('Offer issued for '));
  assert.ok(offerNotif, 'Expected offer issued notification for candidate');
  const openedOfferNotif = (await call(`hiring/notifications/open?notificationId=${offerNotif.id}`, null, candidate.tok, 200)).json;
  assert.equal(openedOfferNotif.targetPath, `/offers/${draftB.offer.id}`);

  // 5d. Also verify ASSESSMENT_PASS re-evaluation when assessment is revoked before issue!
  const oppB2 = (await call('opportunities/create', {
    projectId: projB.id,
    craftId: 'editor',
    title: 'Project B Assistant Editor',
    duties: 'Dailies sync.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 1500,
    amountMax: 2500,
    payBasis: 'DAY',
  }, owner.tok, 201)).json;
  await call('opportunities/transition', { opportunityId: oppB2.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner.tok, 200);
  await call('opportunities/transition', { opportunityId: oppB2.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner.tok, 200);
  const appB2 = (await call('hiring/applications/submit', {
    opportunityId: oppB2.id,
    qualifyingBasis: 'ASSESSMENT_PASS',
    coverNote: 'Qualified via editor assessment.',
  }, candidate.tok, 201)).json;
  await call('hiring/applications/decide', {
    applicationId: appB2.id, nextStatus: 'SHORTLISTED', expectedVersion: 1, respectfulMessage: 'Shortlisted.',
  }, owner.tok, 200);
  const draftB2 = (await call('engagements/offers/draft', {
    applicationId: appB2.id,
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amount: 2000,
    payBasis: 'DAY',
    dutiesSummary: 'Dailies',
    termsText: 'Synthetic offer terms for revoked assessment test.',
  }, owner.tok, 201)).json;
  await runSql(`UPDATE mf_hiring.qualification SET status = 'REVOKED' WHERE id = '${qualEditor}';`);
  const assessRevokedErr = await call('engagements/offers/issue', {
    offerId: draftB2.offer.id,
    expectedVersion: 1,
    localDeadline: '2028-01-15T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
  }, owner.tok, 409);
  assert.equal(assessRevokedErr.json.error, 'CANDIDATE_ELIGIBILITY_REVOKED');

  // 6. Post-revocation visibility across ALL 7 surfaces:
  // 6a. Delegate granted on Project A cannot access Project B; revoked delegate cannot open notifications!
  const dg = (await call('hiring/delegates/grant', {
    projectId: projA.id, delegateId: delegate.id, scope: 'INBOX_RESPONDER', ttlMinutes: 60,
  }, owner.tok, 201)).json;
  await call('hiring/messages/send', { applicationId: provApp.id, body: 'Private owner message excluded from export' }, owner.tok, 201);
  // Cross-project denied
  await call(`hiring/messages?applicationId=${appB.id}`, null, delegate.tok, 403);
  // Allowed on Project A while active
  await call(`hiring/messages?applicationId=${provApp.id}`, null, delegate.tok, 200);
  // Revoke delegate
  await call('hiring/delegates/revoke', { delegateGrantId: dg.id }, owner.tok, 200);
  await call(`hiring/messages?applicationId=${provApp.id}`, null, delegate.tok, 403);
  const delNotifs = (await call('hiring/notifications', null, delegate.tok, 200)).json.inbox;
  assert.ok(delNotifs.length > 0);
  for (const n of delNotifs) {
    const res = await call(`hiring/notifications/open?notificationId=${n.id}`, null, delegate.tok, 403);
    assert.equal(res.json.error, 'DELEGATE_REVOKED');
  }
  // Revoked delegate MUST also get 403 DELEGATE_REVOKED on APPLICATION_STATUS notifications referencing an application_id (RLS hides row)
  const delAppStatusNotifId = randomUUID();
  await runSql(`
    INSERT INTO mf_hiring.notification_inbox(id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
    VALUES ('${delAppStatusNotifId}', '${delegate.id}', 'APPLICATION_STATUS', 'Application status updated', 'Moved to review.', '${provApp.id}', 'j12-del-app-status');
  `);
  const delAppNotifRes = await call(`hiring/notifications/open?notificationId=${delAppStatusNotifId}`, null, delegate.tok, 403);
  assert.equal(delAppNotifRes.json.error, 'DELEGATE_REVOKED');

  // 6b. Export regenerates against current rights after sharing withdrawal and excludes other users' private messages!
  const expReq = (await call('governance/privacy/requests', { kind: 'EXPORT', note: 'J12 export check' }, candidate.tok, 201)).json.request;
  await call('governance/privacy/requests', { kind: 'WITHDRAW_SHARING', note: 'Withdraw contact sharing' }, candidate.tok, 201);
  const expDone = (await call('governance/privacy/export/complete', { requestId: expReq.id }, candidate.tok, 200)).json.request;
  const provExport = expDone.export_payload.applications.find(a => a.id === provApp.id);
  assert.equal(provExport.contactConsentEmail, false);
  assert.equal(provExport.contactConsentPhone, false);
  assert.equal(
    JSON.stringify(expDone.export_payload).includes('Private owner message excluded from export'),
    false,
    'Export must NEVER include other participant private messages',
  );

  // 6c. Hidden OPPORTUNITY disappears from search, detail, blocks new applications AND blocks new assessment attempts!
  await call('governance/moderation/hide', {
    targetType: 'OPPORTUNITY', targetId: oppA.id, targetRevision: 3, reason: 'J12 moderation hide check',
  }, reviewer.tok, 201);
  assert.equal((await call('opportunities/search?q=Cinematographer', null, unrelated.tok, 200)).json.total, 0);
  await call(`opportunities/detail?id=${oppA.id}`, null, unrelated.tok, 404);
  await call('hiring/applications/submit', {
    opportunityId: oppA.id, qualifyingBasis: 'CLEARED_PORTFOLIO', coverNote: 'Should be blocked',
  }, unrelated.tok, 409);
  await call('opportunities/assessments/attempt', {
    taskId: taskA.id, submissionSummary: 'Should be blocked on hidden opportunity',
  }, candidate.tok, 409);

  // 6d. Verify public_portfolio_derivative & mv_creator_stats reflect rights_declared revocation and PROFILE hide!
  const mediaId = randomUUID();
  const checkDeriv = async (expected) => {
    const out = await runSql(`
      SET SESSION AUTHORIZATION mf_auth;
      BEGIN;
      SELECT set_config('manfund.public_target', '${candidate.id}', true);
      SELECT 'DERIV_COUNT=' || count(*)::int FROM mf_profile.public_portfolio_derivative WHERE account_id = '${candidate.id}';
      COMMIT;
    `);
    assert.match(out, new RegExp(`DERIV_COUNT=${expected}\\b`));
  };
  const mvBeforeOut = await runSql(`
    UPDATE mf_profile.portfolio_item SET rights_declared = true, scan_status = 'CLEAN', preview_allowed = true WHERE id = '${item2}';
    INSERT INTO mf_uploads.media_object(id, owner_id, portfolio_id, bucket, object_key, original_sha256, byte_size, scan_status, metadata_stripped, derivative_bytes)
      VALUES ('${mediaId}', '${candidate.id}', '${item2}', 'CLEARED', 'j12/${mediaId}.png', repeat('a', 64), 8, 'CLEARED', true, decode('89504e470d0a1a0a', 'hex'));
    REFRESH MATERIALIZED VIEW mf_profile.mv_creator_stats;
    SELECT 'MV_COUNT=' || cleared_portfolio_count FROM mf_profile.mv_creator_stats WHERE account_id = '${candidate.id}';
  `);
  assert.match(mvBeforeOut, /MV_COUNT=1/);
  await checkDeriv(1);
  const mvAfterOut = await runSql(`
    UPDATE mf_profile.portfolio_item SET rights_declared = false WHERE id = '${item2}';
    REFRESH MATERIALIZED VIEW mf_profile.mv_creator_stats;
    SELECT 'MV_COUNT=' || cleared_portfolio_count FROM mf_profile.mv_creator_stats WHERE account_id = '${candidate.id}';
  `);
  assert.match(mvAfterOut, /MV_COUNT=0/);
  await checkDeriv(0);
  await runSql(`UPDATE mf_profile.portfolio_item SET rights_declared = true WHERE id = '${item2}';`);

  // 6e. Hidden PROFILE disappears from public card, profile search, AND public_portfolio_derivative!
  await call('governance/moderation/hide', {
    targetType: 'PROFILE', targetId: candidate.id, targetRevision: 1, reason: 'J12 profile hide check',
  }, reviewer.tok, 201);
  await call('profile/public?handle=j12cand', null, null, 404);
  assert.equal((await call('opportunities/search?q=j12cand', null, null, 200)).json.profiles.length, 0);
  await checkDeriv(0);

  // 6f. Concurrent mf_processor portfolio flagging racing against mf_auth offer issue serializes via FOR SHARE and fails closed!
  {
    const workerLocker = await db.workerPool.connect();
    let issuePromise;
    try {
      await workerLocker.query('BEGIN');
      const upd = await workerLocker.query(
        "UPDATE mf_profile.portfolio_item SET scan_status = 'FLAGGED', preview_allowed = false WHERE id = $1",
        [item2],
      );
      assert.equal(upd.rowCount, 1);
      issuePromise = call('engagements/offers/issue', {
        offerId: draftB2.offer.id,
        expectedVersion: 1,
        localDeadline: '2028-01-15T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
      }, owner.tok, 409);
      await new Promise(r => setTimeout(r, 150));
      await workerLocker.query('COMMIT');
      const raceRes = await issuePromise;
      assert.equal(raceRes.json.error, 'CANDIDATE_ELIGIBILITY_REVOKED');
    } catch (err) {
      try { await workerLocker.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      workerLocker.release();
    }
  }

  // 6g. Suspended creator disappears from ALL discovery surfaces: starter packs (list/detail/qr/search),
  // collections (list/detail), trends/suggestions, feeds/run, search (posts/articles), og-card, AND oembed!
  await call('discovery/starter-packs/upsert', {
    slug: 'j12-owner-pack', title: 'J12 Owner Pack', description: 'Synthetic pack', memberAccountIds: [delegate.id],
  }, owner.tok, 201);
  await call('discovery/collections/upsert', {
    slug: 'j12-owner-col', title: 'J12 Owner Col', description: 'Synthetic collection', visibility: 'public', itemKind: 'mixed',
  }, owner.tok, 201);
  const feedPostId = randomUUID();
  const articleId = randomUUID();
  await runSql(`
    INSERT INTO mf_community.feed_post(id, author_id, body, visibility, moderation_state, hashtags, created_at)
    VALUES ('${feedPostId}', '${owner.id}', 'Testing #j12unique trend visibility', 'PUBLIC', 'VISIBLE', ARRAY['j12unique'], now());
    INSERT INTO mf_community.article(id, author_id, slug, title, body_markdown, summary, status, published_at, created_at)
    VALUES ('${articleId}', '${owner.id}', 'j12-owner-art', 'Testing j12unique article', 'Article body', 'Summary', 'PUBLISHED', now(), now());
  `);
  // Visible before suspension
  assert.equal((await call('discovery/search?q=J12+Owner&type=packs', null, unrelated.tok, 200)).json.starterPacks.length, 1);
  assert.equal((await call('discovery/starter-packs?q=J12+Owner', null, unrelated.tok, 200)).json.starterPacks.length, 1);
  assert.equal((await call('discovery/starter-packs/detail?slug=j12-owner-pack', null, unrelated.tok, 200)).status, 200);
  assert.equal((await call('discovery/collections', null, unrelated.tok, 200)).json.collections.filter(c => c.slug === 'j12-owner-col').length, 1);
  assert.equal((await call('discovery/collections/detail?slug=j12-owner-col', null, unrelated.tok, 200)).status, 200);
  assert.equal((await call('discovery/search?q=j12unique&type=posts', null, unrelated.tok, 200)).json.posts.length, 1);
  assert.equal((await call('discovery/search?q=j12unique&type=articles', null, unrelated.tok, 200)).json.articles.length, 1);
  assert.equal((await call('discovery/feeds/run?q=j12unique', null, unrelated.tok, 200)).json.items.length, 2);
  assert.ok((await call('discovery/trends?windowHours=24', null, unrelated.tok, 200)).json.trends.some(tr => tr.tag === 'j12unique'));
  assert.equal((await call('discovery/oembed?url=' + encodeURIComponent('http://127.0.0.1:3000/starter-packs/j12-owner-pack'), null, null, 200)).status, 200);
  for (const q of [
    'kind=starter_pack&slug=j12-owner-pack',
    'kind=collection&slug=j12-owner-col',
    `kind=article&id=${articleId}`,
    `kind=post&id=${feedPostId}`,
  ]) {
    const ogRes = await fetch((await app.getUrl()) + '/api/v1/discovery/og-card?' + q);
    assert.equal(ogRes.status, 200, `og-card ${q} should be 200 before suspension`);
  }
  assert.equal((await fetch((await app.getUrl()) + '/api/v1/discovery/starter-packs/qr?slug=j12-owner-pack')).status, 200);

  // Suspend owner account
  await runSql(`UPDATE mf_identity.account SET lifecycle_status = 'TRUST_SUSPENDED' WHERE id = '${owner.id}';`);
  assert.equal((await call('discovery/search?q=J12+Owner&type=packs', null, unrelated.tok, 200)).json.starterPacks.length, 0);
  assert.equal((await call('discovery/starter-packs?q=J12+Owner', null, unrelated.tok, 200)).json.starterPacks.length, 0);
  assert.equal((await call('discovery/starter-packs/detail?slug=j12-owner-pack', null, unrelated.tok, 404)).status, 404);
  assert.equal((await call('discovery/collections', null, unrelated.tok, 200)).json.collections.filter(c => c.slug === 'j12-owner-col').length, 0);
  assert.equal((await call('discovery/collections/detail?slug=j12-owner-col', null, unrelated.tok, 404)).status, 404);
  assert.equal((await call('discovery/search?q=j12unique&type=posts', null, unrelated.tok, 200)).json.posts.length, 0);
  assert.equal((await call('discovery/search?q=j12unique&type=articles', null, unrelated.tok, 200)).json.articles.length, 0);
  assert.equal((await call('discovery/feeds/run?q=j12unique', null, unrelated.tok, 200)).json.items.length, 0);
  assert.equal((await call('discovery/trends?windowHours=24', null, unrelated.tok, 200)).json.trends.some(tr => tr.tag === 'j12unique'), false);
  await call('discovery/oembed?url=' + encodeURIComponent('http://127.0.0.1:3000/starter-packs/j12-owner-pack'), null, null, 404);
  for (const q of [
    'kind=starter_pack&slug=j12-owner-pack',
    'kind=collection&slug=j12-owner-col',
    `kind=article&id=${articleId}`,
    `kind=post&id=${feedPostId}`,
  ]) {
    const ogRes = await fetch((await app.getUrl()) + '/api/v1/discovery/og-card?' + q);
    assert.equal(ogRes.status, 404, `og-card ${q} should be 404 after suspension`);
  }
  assert.equal((await fetch((await app.getUrl()) + '/api/v1/discovery/starter-packs/qr?slug=j12-owner-pack')).status, 404);
});
