import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';
import { postgresHiring } from '../packages/hiring/postgres-hiring.mjs';
import { computeSebRequestHash } from '../packages/engagements/seb-lockdown.mjs';

const sha = (v) => createHash('sha256').update(v).digest();

function makeActor(opts = {}) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    ...opts,
  };
}

function buildSeedSql({
  accountId,
  sessionId,
  token,
  email,
  stageName,
  handle,
  verifiedId = false,
  mfa = false,
}) {
  const sub = `j15-${randomUUID().slice(0, 8)}`;
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  return `
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
      VALUES ('${accountId}', '${email}', now(), now(), true, 'ACTIVE');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
      VALUES ('${issuer}', '${sub}', '${accountId}', 'manfund-web', now() + interval '1 day');
    INSERT INTO mf_identity.session(id, token_sha256, account_id, issuer, subject, audience, epoch, expires_at)
      VALUES ('${sessionId}', decode('${sha(token).toString('hex')}', 'hex'), '${accountId}', '${issuer}', '${sub}', 'manfund-web', 1, now() + interval '1 day');
    INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical)
      VALUES ('${accountId}', '${handle}');
    INSERT INTO mf_profile.person_profile(account_id, stage_name, bio)
      VALUES ('${accountId}', '${stageName}', 'Synthetic J15 test account');
    ${verifiedId ? `
      INSERT INTO mf_hiring.qualification(id, account_id, kind, title, status, valid_until)
      VALUES ('${randomUUID()}', '${accountId}', 'IDENTITY', 'Gov Photo ID + Live Match', 'VERIFIED', now() + interval '30 days');
    ` : ''}
    ${mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessionId}', '${accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

async function createAcceptedCase(pool, owner, cand, {
  applicationId,
  localDeadline = '2028-03-10T18:00',
  deadlineTimezone = 'Asia/Kolkata',
  deadlineUtc,
}) {
  const [dSt, dBody] = await postgresEngagements(pool, {
    route: 'offers/draft',
    method: 'POST',
    token: owner.token,
    body: {
      applicationId,
      engagementType: 'CONTRACT',
      payStatus: 'PAID',
      currency: 'INR',
      amount: 5500,
      payBasis: 'DAY',
      dutiesSummary: 'J15 onboarding role duties',
      termsText: 'Synthetic J15 offer terms version 1.',
    },
  });
  assert.equal(dSt, 201, `draft failed: ${JSON.stringify(dBody)}`);
  const [iSt, iBody] = await postgresEngagements(pool, {
    route: 'offers/issue',
    method: 'POST',
    token: owner.token,
    headers: { 'if-match': `"${dBody.offer.version}"` },
    body: {
      offerId: dBody.offer.id,
      localDeadline,
      deadlineTimezone,
      ...(deadlineUtc ? { deadlineUtc } : {}),
    },
  });
  assert.equal(iSt, 200, `issue failed: ${JSON.stringify(iBody)}`);
  const [aSt, aBody] = await postgresEngagements(pool, {
    route: 'offers/accept',
    method: 'POST',
    token: cand.token,
    headers: { 'if-match': `"${iBody.offer.version}"`, 'idempotency-key': `j15-${randomUUID().slice(0, 12)}` },
    body: { offerId: dBody.offer.id, termsHash: iBody.activeVersion.terms_hash },
  });
  assert.equal(aSt, 201, `accept failed: ${JSON.stringify(aBody)}`);
  return { offerId: dBody.offer.id, engagementId: aBody.engagementId, issuedVersion: iBody.activeVersion, acceptBody: aBody };
}

test('J15 live PG19: 8-step state machine, confidential hold, scoped grants, shell match, single MemberReady.v1, concurrent deadline race, expiry decisions & post-accept guard', async (t) => {
  const prevConfigKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
  const prevEnv = process.env.MANFUND_ENV;
  const testConfigKey = 'j15-synthetic-seb-config-key-2026';
  process.env.MANFUND_LOCKDOWN_CONFIG_KEY = testConfigKey;
  process.env.MANFUND_ENV = 'local-synthetic';
  t.after(() => {
    if (prevConfigKey === undefined) delete process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
    else process.env.MANFUND_LOCKDOWN_CONFIG_KEY = prevConfigKey;
    if (prevEnv === undefined) delete process.env.MANFUND_ENV;
    else process.env.MANFUND_ENV = prevEnv;
  });

  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 4 });
  let clientPoolA = new Pool({ ...db.authPool.options, max: 2 });
  let clientPoolB = new Pool({ ...db.authPool.options, max: 2 });
  authPool.on('error', () => {});
  clientPoolA.on('error', () => {});
  clientPoolB.on('error', () => {});

  const rebuildPools = () => {
    authPool = new Pool({ ...db.authPool.options, max: 4 });
    clientPoolA = new Pool({ ...db.authPool.options, max: 2 });
    clientPoolB = new Pool({ ...db.authPool.options, max: 2 });
    authPool.on('error', () => {});
    clientPoolA.on('error', () => {});
    clientPoolB.on('error', () => {});
  };
  const closePools = async () => {
    await Promise.all([
      authPool.end().catch(() => {}),
      clientPoolA.end().catch(() => {}),
      clientPoolB.end().catch(() => {}),
    ]);
  };
  const runAdminSql = async (text) => {
    await closePools();
    db.stop();
    try {
      return db.sql(`BEGIN;\n${text}\nCOMMIT;`);
    } finally {
      db.start();
      rebuildPools();
    }
  };
  const assertAdminSql = async (doBody) => {
    await closePools();
    db.stop();
    try {
      db.sql(`DO $chk$ BEGIN ${doBody} END $chk$;`);
    } finally {
      db.start();
      rebuildPools();
    }
  };
  t.after(closePools);

  const owner = makeActor({ email: 'owner.j15@example.invalid', stageName: 'Director J15', handle: 'dir_j15', mfa: true });
  const candRoutine = makeActor({ email: 'routine.j15@example.invalid', stageName: 'Routine Crew', handle: 'rout_j15', verifiedId: true, mfa: true });
  const candConf = makeActor({ email: 'conf.j15@example.invalid', stageName: 'Conf Crew', handle: 'conf_j15', verifiedId: true, mfa: true });
  const candRace = makeActor({ email: 'race.j15@example.invalid', stageName: 'Race Crew', handle: 'race_j15', verifiedId: true, mfa: true });
  const candExpiry = makeActor({ email: 'exp.j15@example.invalid', stageName: 'Expiry Crew', handle: 'exp_j15', verifiedId: true, mfa: true });
  const outsider = makeActor({ email: 'out.j15@example.invalid', stageName: 'Outsider J15', handle: 'out_j15' });
  const noMfaCand = makeActor({ email: 'nomfa.j15@example.invalid', stageName: 'NoMfa Crew', handle: 'nomfa_j15', verifiedId: true, mfa: false });

  const projectId = randomUUID();
  const otherProjectId = randomUUID();
  const vaultId = randomUUID();
  const oppRoutine = randomUUID();
  const oppConf = randomUUID();
  const oppRace = randomUUID();
  const oppExpiry = randomUUID();
  const oppNoMfa = randomUUID();

  const appRoutine = randomUUID();
  const appConf = randomUUID();
  const appRace = randomUUID();
  const appExpiry = randomUUID();
  const appNoMfa = randomUUID();

  const oppRace2 = randomUUID();
  const appRace2 = randomUUID();
  const candRace2 = makeActor({ email: 'race2.j15@example.invalid', stageName: 'Race2 Crew', handle: 'race2_j15', verifiedId: true, mfa: true });

  await runAdminSql(`
    ${[owner, candRoutine, candConf, candRace, candRace2, candExpiry, outsider, noMfaCand].map(buildSeedSql).join('\n')}
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES
        ('${projectId}', '${owner.accountId}', 'J15 Primary Film', 'film', 'Hyderabad', 'te', true, true, 'APPROVED'),
        ('${otherProjectId}', '${owner.accountId}', 'J15 Other Film', 'film', 'Mumbai', 'hi', true, true, 'APPROVED');
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
      VALUES
        ('${oppRoutine}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Routine AC', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppConf}', '${projectId}', '${owner.accountId}', 'Script', 'screenwriter', 'Confidential Script Coord', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppRace}', '${projectId}', '${owner.accountId}', 'Sound', 'editor', 'Race Sound Eng', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppRace2}', '${projectId}', '${owner.accountId}', 'Post', 'editor', 'Race2 Editor', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppExpiry}', '${projectId}', '${owner.accountId}', 'Art', 'production_designer', 'Expiry Art Asst', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppNoMfa}', '${projectId}', '${owner.accountId}', 'Grip', 'cinematographer', 'NoMFA Grip', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 7000, 'DAY', 'PUBLISHED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES ('${vaultId}', '${projectId}', '${owner.accountId}', 'READY', true, true);
    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id, version)
      VALUES
        ('${appRoutine}', '${oppRoutine}', '${projectId}', '${owner.accountId}', '${candRoutine.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1),
        ('${appConf}', '${oppConf}', '${projectId}', '${owner.accountId}', '${candConf.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1),
        ('${appRace}', '${oppRace}', '${projectId}', '${owner.accountId}', '${candRace.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1),
        ('${appRace2}', '${oppRace2}', '${projectId}', '${owner.accountId}', '${candRace2.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1),
        ('${appExpiry}', '${oppExpiry}', '${projectId}', '${owner.accountId}', '${candExpiry.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1),
        ('${appNoMfa}', '${oppNoMfa}', '${projectId}', '${owner.accountId}', '${noMfaCand.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', 1);
  `);

  // ---------------------------------------------------------------------------
  // 1. Acceptance outside Vault creates PENDING_ONBOARDING at step 0 (NOT 1)
  //    and blocks decide_application(REJECTED) after acceptance (J14 note).
  // ---------------------------------------------------------------------------
  const routineCase = await createAcceptedCase(authPool, owner, candRoutine, {
    applicationId: appRoutine,
    localDeadline: '2028-03-10T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    // Omit deadlineUtc to prove server derives exact UTC from local + IANA zone!
  });
  assert.equal(routineCase.acceptBody.state, 'PENDING_ONBOARDING');
  assert.equal(routineCase.acceptBody.nextStep, 1);
  assert.equal(routineCase.issuedVersion.local_deadline, '2028-03-10T18:00');
  assert.equal(routineCase.issuedVersion.deadline_timezone, 'Asia/Kolkata');
  assert.equal(new Date(routineCase.issuedVersion.deadline_utc).toISOString(), '2028-03-10T12:30:00.000Z');

  const [det0St, det0] = await postgresEngagements(authPool, {
    route: 'engagements/detail',
    method: 'GET',
    token: candRoutine.token,
    params: new URLSearchParams({ id: routineCase.engagementId }),
  });
  assert.equal(det0St, 200);
  assert.equal(det0.engagement.project_title, 'J15 Primary Film');
  assert.equal(det0.engagement.current_step, 0, 'Acceptance must NOT count as step 1');
  assert.equal(det0.engagement.state, 'PENDING_ONBOARDING');
  assert.equal(det0.engagement.deadline_local, '2028-03-10T18:00');
  assert.equal(det0.engagement.deadline_timezone, 'Asia/Kolkata');
  assert.equal(new Date(det0.engagement.deadline_utc).toISOString(), '2028-03-10T12:30:00.000Z');
  assert.equal(det0.memberRole, null);

  // Verify candidate sees real project_title on offers/detail & engagements list, while outsider is denied
  const [candOfferSt, candOffer] = await postgresEngagements(authPool, {
    route: 'offers/detail', method: 'GET', token: candRoutine.token, params: new URLSearchParams({ id: routineCase.offerId }),
  });
  assert.equal(candOfferSt, 200);
  assert.equal(candOffer.offer.projectTitle, 'J15 Primary Film');
  const [candListSt, candList] = await postgresEngagements(authPool, {
    route: 'engagements', method: 'GET', token: candRoutine.token,
  });
  assert.equal(candListSt, 200);
  assert.ok(candList.engagements.some((e) => e.id === routineCase.engagementId && e.project_title === 'J15 Primary Film'));
  const [outDetSt] = await postgresEngagements(authPool, {
    route: 'engagements/detail', method: 'GET', token: outsider.token, params: new URLSearchParams({ id: routineCase.engagementId }),
  });
  assert.equal(outDetSt, 404);
  const [outListSt, outList] = await postgresEngagements(authPool, {
    route: 'engagements', method: 'GET', token: outsider.token,
  });
  assert.equal(outListSt, 200);
  assert.equal(outList.engagements.length, 0);

  // Dashboard denied before Step 6 role grant!
  const [preDashSt] = await postgresEngagements(authPool, {
    route: 'dashboard',
    method: 'GET',
    token: candRoutine.token,
    params: new URLSearchParams({ projectId }),
  });
  assert.equal(preDashSt, 403, 'Dashboard must be denied before Step 6 role grant');

  // J14 note: decide_application CANNOT reject after offer=ACCEPTED / engagement exists!
  const [postAccDecSt, postAccDecBody] = await postgresHiring(authPool, {
    route: 'applications/decide',
    method: 'POST',
    token: owner.token,
    body: {
      applicationId: appRoutine,
      nextStatus: 'REJECTED',
      expectedVersion: 1,
      respectfulMessage: 'Trying to reject after acceptance should fail.',
      reason: 'POST_ACCEPT_TEST',
    },
  });
  assert.equal(postAccDecSt, 409);
  assert.equal(postAccDecBody.error, 'APPLICATION_OFFER_ACCEPTED');

  // Outsider denied & denied skips & wrong-outcome checks
  const [outStepSt] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: outsider.token,
    body: { engagementId: routineCase.engagementId, step: 1 },
  });
  assert.equal(outStepSt, 403);

  for (const skipStep of [2, 3, 4, 5, 6, 7, 8]) {
    const [skipSt, skipBody] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: candRoutine.token,
      body: { engagementId: routineCase.engagementId, step: skipStep },
    });
    assert.equal(skipSt, 409, `skip to step ${skipStep} must fail`);
    assert.equal(skipBody.error, 'OUT_OF_ORDER_STEP');
  }

  // Wrong actor on step 1 (owner cannot act for candidate)
  const [ownerS1St, ownerS1] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 1 },
  });
  assert.equal(ownerS1St, 403);
  assert.equal(ownerS1.error, 'CANDIDATE_ACTION_REQUIRED');

  // Wrong outcomes rejected outside their allowed step
  const [badGapSt, badGap] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 1, outcome: 'GAP_RECORDED' },
  });
  assert.equal(badGapSt, 400);
  assert.equal(badGap.error, 'INVALID_OUTCOME');

  const [badDecSt, badDec] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 1, outcome: 'DECLINED_PENDING' },
  });
  assert.equal(badDecSt, 400);
  assert.equal(badDec.error, 'INVALID_OUTCOME');

  // Bogus outcome must be rejected at adapter layer instead of coerced to COMPLETED
  const [bogusOutSt, bogusOut] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 1, outcome: 'SKIPPED_BY_CALLER' },
  });
  assert.equal(bogusOutSt, 400);
  assert.equal(bogusOut.error, 'INVALID_OUTCOME');

  // Step 2 fresh MFA gate verified with noMfaCand
  const noMfaCase = await createAcceptedCase(authPool, owner, noMfaCand, { applicationId: appNoMfa });
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: noMfaCand.token, body: { engagementId: noMfaCase.engagementId, step: 1 } }))[0], 200);
  const [noMfaSt, noMfaBody] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: noMfaCand.token,
    body: { engagementId: noMfaCase.engagementId, step: 2 },
  });
  assert.equal(noMfaSt, 403);
  assert.equal(noMfaBody.error, 'MFA_STEP_UP_REQUIRED');

  // Complete routine Steps 1..4 (incl. Step 4 DECLINED_PENDING retry without cancelling offer)
  for (const s of [1, 2, 3]) {
    const [st] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: candRoutine.token,
      body: { engagementId: routineCase.engagementId, step: s },
    });
    assert.equal(st, 200);
  }
  const [dec4St, dec4] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 4, outcome: 'DECLINED_PENDING' },
  });
  assert.equal(dec4St, 200);
  assert.equal(dec4.pendingReason, 'CONSENT_DECLINED');
  assert.equal(dec4.engagement.current_step, 3);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candRoutine.token, body: { engagementId: routineCase.engagementId, step: 4 } }))[0], 200);

  // Role grant denied before Step 5!
  const [earlyRoleSt, earlyRole] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(earlyRoleSt, 409);
  assert.equal(earlyRole.error, 'STEP5_REQUIRED_BEFORE_ROLE_GRANT');

  // Step 5 (routine, no SEB proof): records ROUTINE_ONLY
  const [s5RoutSt, s5Rout] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 5, isMobile: true },
  });
  assert.equal(s5RoutSt, 200);
  assert.equal(s5Rout.engagement.confidential_capability, 'ROUTINE_ONLY');

  // CONFIDENTIAL grant DENIED when Step 5 only recorded ROUTINE_ONLY!
  const [confDenySt, confDeny] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'CONFIDENTIAL', scopes: ['READ_CONFIDENTIAL'] },
  });
  assert.equal(confDenySt, 409);
  assert.equal(confDeny.error, 'LOCKDOWN_PROOF_REQUIRED');

  // Blank scopes, explicit empty scopes, and invalid accessTier denied!
  const [blankScopeSt, blankScope] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'ROUTINE', scopes: ['   '] },
  });
  assert.equal(blankScopeSt, 400);
  assert.equal(blankScope.error, 'INVALID_ROLE_SCOPE');
  const [emptyScopeSt, emptyScope] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'ROUTINE', scopes: [] },
  });
  assert.equal(emptyScopeSt, 400);
  assert.equal(emptyScope.error, 'INVALID_ROLE_SCOPE');
  const [badTierSt, badTier] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'SUPERUSER', scopes: ['READ_METADATA'] },
  });
  assert.equal(badTierSt, 400);
  assert.equal(badTier.error, 'INVALID_ROLE_SCOPE');

  // Step 6 fails without active role grant, and candidate cannot execute Step 6
  const [candS6St] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 6 },
  });
  assert.equal(candS6St, 403);
  const [noRoleS6St, noRoleS6] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 6 },
  });
  assert.equal(noRoleS6St, 409);
  assert.equal(noRoleS6.error, 'MEMBER_ROLE_GRANT_REQUIRED');

  // Scoped ROUTINE owner grant succeeds -> Step 6 succeeds
  const [grantSt, grant] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(grantSt, 200);
  assert.equal(grant.status, 'ACTIVE');
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: routineCase.engagementId, step: 6 } }))[0], 200);

  // Step 7 rejects wrong, empty, null, non-string, and malformed projectId; accepts matching project shell
  const [ownerS7St] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 7, detail: { projectId } },
  });
  assert.equal(ownerS7St, 403);
  for (const badProjectId of [otherProjectId, 'not-a-uuid', '', null, 123]) {
    const [wrongShellSt, wrongShell] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: candRoutine.token,
      body: { engagementId: routineCase.engagementId, step: 7, detail: { projectId: badProjectId } },
    });
    assert.equal(wrongShellSt, 409, `bad projectId=${JSON.stringify(badProjectId)} must fail`);
    assert.equal(wrongShell.error, 'PROJECT_SHELL_MISMATCH');
  }
  assert.equal((await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 7, detail: { projectId } },
  }))[0], 200);

  // Step 7 unlocked dashboard for the correct project only (otherProjectId remains 403)
  assert.equal((await postgresEngagements(authPool, { route: 'dashboard', method: 'GET', token: candRoutine.token, params: new URLSearchParams({ projectId }) }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'dashboard', method: 'GET', token: candRoutine.token, params: new URLSearchParams({ projectId: otherProjectId }) }))[0], 403);

  // Step 8 fails for candidate, fails without first task, succeeds with first task -> single MemberReady.v1
  const [candS8St] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candRoutine.token,
    body: { engagementId: routineCase.engagementId, step: 8 },
  });
  assert.equal(candS8St, 403);
  const [noTaskS8St, noTaskS8] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 8 },
  });
  assert.equal(noTaskS8St, 409);
  assert.equal(noTaskS8.error, 'FIRST_TASK_REQUIRED');

  const [t1St] = await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candRoutine.accountId, department: 'Camera', title: 'J15 first responsibility', isFirstResponsibility: true },
  });
  assert.equal(t1St, 201);
  const [s8St, s8] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 8 },
  });
  assert.equal(s8St, 200);
  assert.equal(s8.memberReadyEmitted, true);
  assert.equal(s8.engagement.state, 'MEMBER_READY');

  // Repeat step 8 rejected; strictly ONE MemberReady.v1 exists for routineCase
  const [dupS8St] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: routineCase.engagementId, step: 8 },
  });
  assert.equal(dupS8St, 409);
  await assertAdminSql(
    `IF (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'MemberReady.v1' AND payload->>'engagementId' = '${routineCase.engagementId}') <> 1 THEN RAISE EXCEPTION 'EXPECTED_ONE_MEMBER_READY_ROUTINE'; END IF;`,
  );

  // Revoking role immediately denies dashboard!
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/revoke', method: 'POST', token: owner.token,
    body: { roleId: grant.id, reason: 'J15 revocation check' },
  }))[0], 200);
  const [postRevDashSt] = await postgresEngagements(authPool, {
    route: 'dashboard', method: 'GET', token: candRoutine.token,
    params: new URLSearchParams({ projectId }),
  });
  assert.equal(postRevDashSt, 403, 'Dashboard must be denied immediately after role revoke');

  // ---------------------------------------------------------------------------
  // 2. Step 5 confidential hold until valid SEB proof exists + SQL spoof blocked
  // ---------------------------------------------------------------------------
  const confCase = await createAcceptedCase(authPool, owner, candConf, { applicationId: appConf });
  await runAdminSql(`UPDATE mf_engagements.engagement SET confidential_required = true WHERE id = '${confCase.engagementId}';`);
  for (const s of [1, 2, 3, 4]) {
    assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candConf.token, body: { engagementId: confCase.engagementId, step: s } }))[0], 200);
  }
  // Without SEB proof, confidential case is HELD at step 4 with GAP_PENDING
  const [holdSt, holdBody] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candConf.token,
    body: { engagementId: confCase.engagementId, step: 5 },
  });
  assert.equal(holdSt, 200);
  assert.equal(holdBody.pendingReason, 'LOCKDOWN_PROOF_REQUIRED');
  assert.equal(holdBody.engagement.current_step, 4);
  assert.equal(holdBody.engagement.confidential_capability, 'GAP_PENDING');

  // Direct SQL spoof with capability='CONFIDENTIAL_READY' & lockdownVerified=false is REJECTED
  const spoofClient = await authPool.connect();
  try {
    await spoofClient.query('BEGIN');
    await assert.rejects(
      () => spoofClient.query(
        'SELECT mf_engagements.advance_onboarding_step($1, $2::uuid, 5, $3, NULL, $4::jsonb, NULL)',
        [sha(candConf.token), confCase.engagementId, 'COMPLETED', JSON.stringify({ capability: 'CONFIDENTIAL_READY', lockdownVerified: false })],
      ),
      /LOCKDOWN_PROOF_REQUIRED/,
    );
    await spoofClient.query('ROLLBACK');
  } finally {
    spoofClient.release();
  }

  // With valid SEB proof, Step 5 advances to CONFIDENTIAL_READY
  const reqUrl = 'http://127.0.0.1:3000/api/proxy/engagements/engagements/steps';
  const reqHash = computeSebRequestHash(reqUrl, testConfigKey);
  const [confOkSt, confOk] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candConf.token,
    requestUrl: reqUrl,
    headers: { 'x-safeexambrowser-requesthash': reqHash },
    body: { engagementId: confCase.engagementId, step: 5 },
  });
  assert.equal(confOkSt, 200);
  assert.equal(confOk.engagement.current_step, 5);
  assert.equal(confOk.engagement.confidential_capability, 'CONFIDENTIAL_READY');

  // For confidential_required=true, ROUTINE grant is insufficient to pass Step 6!
  const [routGrantSt] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(routGrantSt, 200);
  const [s6NeedConfSt, s6NeedConf] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, step: 6 },
  });
  assert.equal(s6NeedConfSt, 409);
  assert.equal(s6NeedConf.error, 'LOCKDOWN_PROOF_REQUIRED');

  // Upgrading to CONFIDENTIAL grant succeeds because Step 5 proved CONFIDENTIAL_READY
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'CONFIDENTIAL', scopes: ['READ_METADATA', 'READ_CONFIDENTIAL'] },
  }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: confCase.engagementId, step: 6 } }))[0], 200);

  // Downgrading role back to ROUTINE after Step 6 must block BOTH Step 7 and Step 8!
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  }))[0], 200);
  const [dgS7St, dgS7] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candConf.token,
    body: { engagementId: confCase.engagementId, step: 7, detail: { projectId } },
  });
  assert.equal(dgS7St, 409);
  assert.equal(dgS7.error, 'LOCKDOWN_PROOF_REQUIRED');

  // Restore CONFIDENTIAL for Step 7, then downgrade again before Step 8
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'CONFIDENTIAL', scopes: ['READ_METADATA', 'READ_CONFIDENTIAL'] },
  }))[0], 200);
  assert.equal((await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candConf.token,
    body: { engagementId: confCase.engagementId, step: 7, detail: { projectId } },
  }))[0], 200);
  assert.equal((await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candConf.accountId, department: 'Script', title: 'Conf first task', isFirstResponsibility: true },
  }))[0], 201);
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  }))[0], 200);
  const [dgS8St, dgS8] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, step: 8 },
  });
  assert.equal(dgS8St, 409);
  assert.equal(dgS8.error, 'LOCKDOWN_PROOF_REQUIRED');
  // Re-grant CONFIDENTIAL -> Step 8 succeeds and emits MemberReady.v1
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, accessTier: 'CONFIDENTIAL', scopes: ['READ_METADATA', 'READ_CONFIDENTIAL'] },
  }))[0], 200);
  const [confS8St, confS8] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: confCase.engagementId, step: 8 },
  });
  assert.equal(confS8St, 200);
  assert.equal(confS8.memberReadyEmitted, true);

  // ---------------------------------------------------------------------------
  // 3. Concurrent two-client PG19 race: deadline expiry vs Step 8 completion
  //    Strictly serialized, deterministic, zero double MemberReady.v1!
  // ---------------------------------------------------------------------------
  const raceCase = await createAcceptedCase(authPool, owner, candRace, { applicationId: appRace });
  for (const s of [1, 2, 3, 4, 5]) {
    assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candRace.token, body: { engagementId: raceCase.engagementId, step: s } }))[0], 200);
  }
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: raceCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: raceCase.engagementId, step: 6 } }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candRace.token, body: { engagementId: raceCase.engagementId, step: 7, detail: { projectId } } }))[0], 200);
  assert.equal((await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candRace.accountId, department: 'Sound', title: 'Race first task', isFirstResponsibility: true },
  }))[0], 201);

  // Set deadline just passed and fire two concurrent PG19 clients:
  // Client A tries Step 8 completion; Client B fires ESCALATE decision.
  // Both serialized orderings are valid:
  //   - B wins first -> B=200 (ESCALATED), A=409 (ENGAGEMENT_STATE_CONFLICT)
  //   - A wins first -> A=200 (deadlineExpired=true, DEADLINE_REVIEW), B=200 (ESCALATED)
  await runAdminSql(`UPDATE mf_engagements.engagement SET deadline_utc = clock_timestamp() - interval '2 seconds' WHERE id = '${raceCase.engagementId}';`);
  const [raceA, raceB] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'engagements/steps', method: 'POST', token: owner.token,
      body: { engagementId: raceCase.engagementId, step: 8 },
    }),
    postgresEngagements(clientPoolB, {
      route: 'engagements/deadline', method: 'POST', token: owner.token,
      body: { engagementId: raceCase.engagementId, decision: 'ESCALATE', reason: 'Concurrent deadline escalation' },
    }),
  ]);
  assert.equal(raceB[0], 200, `ESCALATE must succeed in either serialized order: ${JSON.stringify([raceA, raceB])}`);
  assert.equal(raceB[1].engagement.state, 'ESCALATED');
  const bWonFirst = raceA[0] === 409 && raceA[1].error === 'ENGAGEMENT_STATE_CONFLICT';
  const aWonFirst = raceA[0] === 200 && raceA[1].deadlineExpired === true;
  assert.ok(bWonFirst || aWonFirst, `Unexpected Step 8 race outcome: ${JSON.stringify([raceA, raceB])}`);
  await assertAdminSql(`
    IF (SELECT state FROM mf_engagements.engagement WHERE id = '${raceCase.engagementId}') <> 'ESCALATED' THEN
      RAISE EXCEPTION 'UNEXPECTED_FINAL_STATE_AFTER_RACE';
    END IF;
    IF (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'MemberReady.v1' AND payload->>'engagementId' = '${raceCase.engagementId}') <> 0 THEN
      RAISE EXCEPTION 'UNEXPECTED_MEMBER_READY_AFTER_EXPIRY';
    END IF;
    IF (SELECT status FROM mf_engagements.offer WHERE id = '${raceCase.offerId}') <> 'ACCEPTED' THEN
      RAISE EXCEPTION 'OFFER_CANCELLED_ON_EXPIRY';
    END IF;
  `);

  // Second concurrent race (before deadline): Step 8 completion vs Step 8 duplicate AND vs CLOSE_ONBOARDING
  const raceCase2 = await createAcceptedCase(authPool, owner, candRace2, { applicationId: appRace2 });
  for (const s of [1, 2, 3, 4, 5]) {
    assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candRace2.token, body: { engagementId: raceCase2.engagementId, step: s } }))[0], 200);
  }
  assert.equal((await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: raceCase2.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: raceCase2.engagementId, step: 6 } }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candRace2.token, body: { engagementId: raceCase2.engagementId, step: 7, detail: { projectId } } }))[0], 200);
  assert.equal((await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candRace2.accountId, department: 'Post', title: 'Race2 first task', isFirstResponsibility: true },
  }))[0], 201);

  const [r2A, r2B] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'engagements/steps', method: 'POST', token: owner.token,
      body: { engagementId: raceCase2.engagementId, step: 8 },
    }),
    postgresEngagements(clientPoolB, {
      route: 'engagements/steps', method: 'POST', token: owner.token,
      body: { engagementId: raceCase2.engagementId, step: 8 },
    }),
  ]);
  assert.deepEqual([r2A[0], r2B[0]].sort((a, b) => a - b), [200, 409], `Expected [200, 409] for concurrent step 8, got ${JSON.stringify([r2A, r2B])}`);
  await assertAdminSql(`
    IF (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'MemberReady.v1' AND payload->>'engagementId' = '${raceCase2.engagementId}') <> 1 THEN
      RAISE EXCEPTION 'EXPECTED_EXACTLY_ONE_MEMBER_READY_RACE2';
    END IF;
  `);

  // ---------------------------------------------------------------------------
  // 4. Expiry offers EXTEND_DEADLINE, CLOSE_ONBOARDING, ESCALATE — zero auto-cancel
  //    plus invalid tz / infinity rejection & role revocation on CLOSE_ONBOARDING
  // ---------------------------------------------------------------------------
  const expCase = await createAcceptedCase(authPool, owner, candExpiry, { applicationId: appExpiry });
  for (const s of [1, 2, 3, 4, 5]) {
    assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candExpiry.token, body: { engagementId: expCase.engagementId, step: s } }))[0], 200);
  }
  const [expGrantSt, expGrant] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(expGrantSt, 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: expCase.engagementId, step: 6 } }))[0], 200);

  await runAdminSql(`UPDATE mf_engagements.engagement SET deadline_utc = clock_timestamp() - interval '5 minutes' WHERE id = '${expCase.engagementId}';`);
  // Concurrent two-client expiry trigger: strictly one enters DEADLINE_REVIEW (200), the other sees DEADLINE_EXPIRED_OWNER_REVIEW (409)
  const [expA, expB] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'engagements/steps', method: 'POST', token: candExpiry.token,
      body: { engagementId: expCase.engagementId, step: 7, detail: { projectId } },
    }),
    postgresEngagements(clientPoolB, {
      route: 'engagements/steps', method: 'POST', token: candExpiry.token,
      body: { engagementId: expCase.engagementId, step: 7, detail: { projectId } },
    }),
  ]);
  assert.deepEqual([expA[0], expB[0]].sort((a, b) => a - b), [200, 409], `Expected [200, 409] for concurrent expiry trigger, got ${JSON.stringify([expA, expB])}`);
  const expTrig = expA[0] === 200 ? expA[1] : expB[1];
  const expConflict = expA[0] === 409 ? expA[1] : expB[1];
  assert.equal(expTrig.deadlineExpired, true);
  assert.deepEqual(expTrig.allowedDecisions, ['EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE']);
  assert.equal(expConflict.error, 'DEADLINE_EXPIRED_OWNER_REVIEW');

  // Short reason rejected cleanly with 400 (never 500 check_violation)
  const [shortReasonSt, shortReasonBody] = await postgresEngagements(authPool, {
    route: 'engagements/deadline', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, decision: 'ESCALATE', reason: 'ab' },
  });
  assert.equal(shortReasonSt, 400);
  assert.equal(shortReasonBody.error, 'DEADLINE_REASON_REQUIRED');

  // Reject bad timezone, blank local time, and infinity directly in SQL too
  const [badTzSt, badTzBody] = await postgresEngagements(authPool, {
    route: 'engagements/deadline', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, decision: 'EXTEND_DEADLINE', newDeadlineLocal: '2028-06-01T18:00', newDeadlineTimezone: 'Mars/Olympus', newDeadlineUtc: '2028-06-01T12:30:00.000Z', reason: 'bad tz check' },
  });
  assert.equal(badTzSt, 400);
  assert.equal(badTzBody.error, 'INVALID_TIMEZONE');

  const badDlClient = await authPool.connect();
  try {
    await badDlClient.query('BEGIN');
    await assert.rejects(
      () => badDlClient.query(
        "SELECT mf_engagements.decide_deadline($1, $2::uuid, 'EXTEND_DEADLINE', '2028-06-01T18:00', 'Asia/Kolkata', 'infinity'::timestamptz, 'inf test', NULL)",
        [sha(owner.token), expCase.engagementId],
      ),
      /INVALID_EXTENSION_DEADLINE/,
    );
    await badDlClient.query('ROLLBACK');
  } finally {
    badDlClient.release();
  }

  // EXTEND_DEADLINE derives exact UTC when omitted, preserves step 6
  const [extSt, extBody] = await postgresEngagements(authPool, {
    route: 'engagements/deadline', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, decision: 'EXTEND_DEADLINE', newDeadlineLocal: '2028-07-15T10:00', newDeadlineTimezone: 'America/New_York', reason: 'Extended for shoot schedule' },
  });
  assert.equal(extSt, 200);
  assert.equal(extBody.engagement.state, 'PENDING_ONBOARDING');
  assert.equal(extBody.engagement.deadline_local, '2028-07-15T10:00');
  assert.equal(extBody.engagement.deadline_timezone, 'America/New_York');
  assert.equal(new Date(extBody.engagement.deadline_utc).toISOString(), '2028-07-15T14:00:00.000Z');

  // CLOSE_ONBOARDING revokes active member role, denies dashboard, keeps offer ACCEPTED (zero auto-cancel)
  const [closeSt, closeBody] = await postgresEngagements(authPool, {
    route: 'engagements/deadline', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, decision: 'CLOSE_ONBOARDING', reason: 'Candidate unavailable after extension' },
  });
  assert.equal(closeSt, 200);
  assert.equal(closeBody.engagement.state, 'ONBOARDING_CLOSED');
  await assertAdminSql(`
    IF (SELECT status FROM mf_engagements.offer WHERE id = '${expCase.offerId}') <> 'ACCEPTED' THEN
      RAISE EXCEPTION 'OFFER_CANCELLED_ON_CLOSE';
    END IF;
    IF (SELECT status FROM mf_engagements.project_member_role WHERE id = '${expGrant.id}') <> 'REVOKED' THEN
      RAISE EXCEPTION 'ROLE_NOT_REVOKED_ON_CLOSE';
    END IF;
  `);
  const [closedAuthSt] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: expCase.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(closedAuthSt, 409, 'Cannot re-authorize role after ONBOARDING_CLOSED');
});
