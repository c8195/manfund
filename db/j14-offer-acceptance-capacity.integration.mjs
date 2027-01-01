import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';

const sha = (v) => createHash('sha256').update(v).digest();
const shaHex = (v) => createHash('sha256').update(v).digest('hex');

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
  expiredId = false,
  mfa = false,
}) {
  const sub = `j14-${randomUUID().slice(0, 8)}`;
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
      VALUES ('${accountId}', '${stageName}', 'Synthetic J14 test account');
    ${verifiedId ? `
      INSERT INTO mf_hiring.qualification(id, account_id, kind, title, status, valid_until)
      VALUES ('${randomUUID()}', '${accountId}', 'IDENTITY', 'Gov Photo ID + Live Match', 'VERIFIED',
              ${expiredId ? "now() - interval '1 day'" : "now() + interval '30 days'"});
    ` : ''}
    ${mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessionId}', '${accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

async function draftAndIssue(pool, ownerToken, {
  applicationId,
  amount = 4500,
  currency = 'INR',
  payBasis = 'DAY',
  payStatus = 'PAID',
  dutiesSummary = 'First Assistant Camera unit duties',
  termsText = 'Synthetic J14 offer contract terms version 1.',
  localDeadline = '2028-02-15T18:00',
  deadlineTimezone = 'Asia/Kolkata',
  deadlineUtc = new Date(Date.now() + 14 * 86400_000).toISOString(),
}) {
  const [dSt, dBody] = await postgresEngagements(pool, {
    route: 'offers/draft',
    method: 'POST',
    token: ownerToken,
    body: {
      applicationId,
      engagementType: 'CONTRACT',
      payStatus,
      currency: payStatus === 'PAID' ? currency : undefined,
      amount: payStatus === 'PAID' ? amount : undefined,
      payBasis: payStatus === 'PAID' ? payBasis : undefined,
      dutiesSummary,
      termsText,
    },
  });
  assert.equal(dSt, 201, `draft failed: ${JSON.stringify(dBody)}`);
  const [iSt, iBody] = await postgresEngagements(pool, {
    route: 'offers/issue',
    method: 'POST',
    token: ownerToken,
    headers: { 'if-match': `"${dBody.offer.version}"` },
    body: {
      offerId: dBody.offer.id,
      localDeadline,
      deadlineTimezone,
      deadlineUtc,
    },
  });
  assert.equal(iSt, 200, `issue failed: ${JSON.stringify(iBody)}`);
  return { offer: iBody.offer, activeVersion: iBody.activeVersion };
}

test('J14 live PG19: proof/vault/terms/capacity gates, two-client last-position race, distinct slot, idempotency replay/conflict, stale edits, compensation', async (t) => {
  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 4 });
  authPool.on('error', () => {});
  let clientPoolA = new Pool({ ...db.authPool.options, max: 2 });
  let clientPoolB = new Pool({ ...db.authPool.options, max: 2 });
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
  t.after(closePools);

  const owner = makeActor({ email: 'owner.j14@example.invalid', stageName: 'Director J14', handle: 'dir_j14', mfa: true });
  const cand1 = makeActor({ email: 'c1.j14@example.invalid', stageName: 'Asha J14', handle: 'asha_j14', verifiedId: true, mfa: true });
  const cand2 = makeActor({ email: 'c2.j14@example.invalid', stageName: 'Vikram J14', handle: 'vikram_j14', verifiedId: true, mfa: true });
  const cand3 = makeActor({ email: 'c3.j14@example.invalid', stageName: 'Meera J14', handle: 'meera_j14', verifiedId: true, mfa: true });
  const cand4 = makeActor({ email: 'c4.j14@example.invalid', stageName: 'Rohan J14', handle: 'rohan_j14', verifiedId: true, mfa: true });
  const outsider = makeActor({ email: 'out.j14@example.invalid', stageName: 'Outsider J14', handle: 'out_j14' });

  const projectId = randomUUID();
  const vaultId = randomUUID();
  const oppRace = randomUUID();       // headcount = 1, two competing candidates
  const oppDistinct = randomUUID();   // distinct available position on same project
  const oppGates = randomUUID();      // proof/vault/deadline gate tests (cand1 rejected, cand2 withdrawn, cand3 provisional, cand4 id revoked)
  const oppGates2 = randomUUID();     // second gate opportunity (cand3 portfolio flagged, cand4 deadline expired)
  const oppIdemRace = randomUUID();   // concurrent same-key replay test
  const oppRevise = randomUUID();     // stale edit & compensation variance tests

  const projGateId = randomUUID();
  const vaultGateId = randomUUID();
  const oppProjRevoke = randomUUID();

  const appRace1 = randomUUID();
  const appRace2 = randomUUID();
  const appDistinct2 = randomUUID();
  const appRej = randomUUID();
  const appWdr = randomUUID();
  const appProv = randomUUID();
  const appPort = randomUUID();
  const appIdRev = randomUUID();
  const appDlExp = randomUUID();
  const appProjRev = randomUUID();
  const appIdem = randomUUID();
  const appRev = randomUUID();

  const provAssessId = randomUUID();
  const portItemId = randomUUID();
  const candIdQualId = randomUUID();

  const seedParts = [owner, cand1, cand2, cand3, cand4, outsider].map(buildSeedSql);
  await runAdminSql(`
    ${seedParts.join('\n')}
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES
        ('${projectId}', '${owner.accountId}', 'J14 Monsoon Unit', 'film', 'Hyderabad', 'te', true, true, 'APPROVED'),
        ('${projGateId}', '${owner.accountId}', 'J14 Verification Gate Unit', 'film', 'Mumbai', 'hi', true, true, 'APPROVED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES
        ('${vaultId}', '${projectId}', '${owner.accountId}', 'READY', true, true),
        ('${vaultGateId}', '${projGateId}', '${owner.accountId}', 'READY', true, true);
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
      VALUES
        ('${oppRace}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'First AC (last slot)', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppDistinct}', '${projectId}', '${owner.accountId}', 'Sound', 'cinematographer', 'Second Sound Mixer (distinct slot)', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 6000, 'DAY', 'PUBLISHED'),
        ('${oppGates}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Gate Check Role', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppGates2}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Gate Check Role 2', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppIdemRace}', '${projectId}', '${owner.accountId}', 'Lighting', 'cinematographer', 'Idempotency Race Role', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 3000, 5000, 'DAY', 'PUBLISHED'),
        ('${oppRevise}', '${projectId}', '${owner.accountId}', 'Art', 'cinematographer', 'Stale Edit Role', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED'),
        ('${oppProjRevoke}', '${projGateId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Project Proof Gate Role', 'hi', 'Mumbai', 'CONTRACT', 'PAID', 'INR', 6000, 8000, 'DAY', 'PUBLISHED');

    -- Clear identity row we will explicitly revoke on cand4 later
    DELETE FROM mf_hiring.qualification WHERE account_id = '${cand4.accountId}' AND kind = 'IDENTITY';
    INSERT INTO mf_hiring.qualification(id, account_id, kind, title, status, valid_until)
      VALUES ('${candIdQualId}', '${cand4.accountId}', 'IDENTITY', 'Revocable Gov ID', 'VERIFIED', now() + interval '30 days');

    -- Craft-scoped assessment for provisional cand3
    INSERT INTO mf_hiring.qualification(id, account_id, kind, craft_id, title, status, valid_until)
      VALUES ('${provAssessId}', '${cand3.accountId}', 'ASSESSMENT', 'cinematographer', 'First AC Assessment', 'VERIFIED', now() + interval '30 days');

    -- Cleared portfolio item referenced as evidence_id on appPort (cand3)
    INSERT INTO mf_profile.portfolio_item(id, account_id, title, rights_declared, preview_allowed, scan_status)
      VALUES ('${portItemId}', '${cand3.accountId}', 'J14 Camera Reel Frame', true, true, 'CLEAN');

    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id, evidence_id)
      VALUES
        ('${appRace1}', '${oppRace}', '${projectId}', '${owner.accountId}', '${cand1.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appRace2}', '${oppRace}', '${projectId}', '${owner.accountId}', '${cand2.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appDistinct2}', '${oppDistinct}', '${projectId}', '${owner.accountId}', '${cand2.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appRej}', '${oppGates}', '${projectId}', '${owner.accountId}', '${cand1.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appWdr}', '${oppGates}', '${projectId}', '${owner.accountId}', '${cand2.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appProv}', '${oppGates}', '${projectId}', '${owner.accountId}', '${cand3.accountId}', 'PROVISIONAL_PENDING_REVIEW', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appPort}', '${oppGates2}', '${projectId}', '${owner.accountId}', '${cand3.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', '${portItemId}'),
        ('${appIdRev}', '${oppGates}', '${projectId}', '${owner.accountId}', '${cand4.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appDlExp}', '${oppGates2}', '${projectId}', '${owner.accountId}', '${cand4.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appProjRev}', '${oppProjRevoke}', '${projGateId}', '${owner.accountId}', '${cand1.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appIdem}', '${oppIdemRace}', '${projectId}', '${owner.accountId}', '${cand3.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL),
        ('${appRev}', '${oppRevise}', '${projectId}', '${owner.accountId}', '${cand4.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}', NULL);
  `);

  // Give oppGates & oppGates2 enough headcount so gate failures are strictly proof/vault/state, never capacity.
  for (const oid of [oppGates, oppGates2]) {
    const [hcGatesSt] = await postgresEngagements(authPool, {
      route: 'vacancies/headcount',
      method: 'POST',
      token: owner.token,
      body: { opportunityId: oid, totalHeadcount: 10 },
    });
    assert.equal(hcGatesSt, 200);
  }

  // 1) Last-position race across two independent PG19 clients (mf_auth)
  const race1 = await draftAndIssue(authPool, owner.token, { applicationId: appRace1, amount: 4500 });
  const race2 = await draftAndIssue(authPool, owner.token, { applicationId: appRace2, amount: 6500 });
  const distinct2 = await draftAndIssue(authPool, owner.token, { applicationId: appDistinct2, amount: 5000 });

  const [res1, res2] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'offers/accept',
      method: 'POST',
      token: cand1.token,
      headers: { 'if-match': `"${race1.offer.version}"`, 'idempotency-key': 'j14-race-c1' },
      body: { offerId: race1.offer.id, termsHash: race1.activeVersion.terms_hash },
    }),
    postgresEngagements(clientPoolB, {
      route: 'offers/accept',
      method: 'POST',
      token: cand2.token,
      headers: { 'if-match': `"${race2.offer.version}"`, 'idempotency-key': 'j14-race-c2' },
      body: { offerId: race2.offer.id, termsHash: race2.activeVersion.terms_hash },
    }),
  ]);

  const outcomes = [
    { who: 'cand1', actor: cand1, issued: race1, key: 'j14-race-c1', status: res1[0], body: res1[1] },
    { who: 'cand2', actor: cand2, issued: race2, key: 'j14-race-c2', status: res2[0], body: res2[1] },
  ];
  const winners = outcomes.filter((o) => o.status === 201);
  const losers = outcomes.filter((o) => o.status === 409);
  assert.equal(winners.length, 1, `expected strictly 1 winner, got ${JSON.stringify(outcomes)}`);
  assert.equal(losers.length, 1, `expected strictly 1 loser, got ${JSON.stringify(outcomes)}`);
  assert.equal(losers[0].body.error, 'VACANCY_FILLED');
  assert.equal(winners[0].body.state, 'PENDING_ONBOARDING');
  assert.equal(winners[0].body.nextStep, 1);

  // Verify capacity invariants directly via PG superuser
  await runAdminSql(`
    DO $$
    DECLARE v text;
    BEGIN
      SELECT
        (SELECT filled_count FROM mf_engagements.vacancy_capacity WHERE opportunity_id = '${oppRace}') || '|' ||
        (SELECT count(*) FROM mf_engagements.offer_acceptance WHERE offer_id IN ('${race1.offer.id}','${race2.offer.id}')) || '|' ||
        (SELECT count(*) FROM mf_engagements.engagement WHERE opportunity_id = '${oppRace}') || '|' ||
        (SELECT count(*) FROM mf_engagements.project_member_role WHERE project_id = '${projectId}') || '|' ||
        (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'OfferAccepted.v1' AND payload->>'offerId' IN ('${race1.offer.id}','${race2.offer.id}'))
      INTO v;
      IF v IS DISTINCT FROM '1|1|1|0|1' THEN
        RAISE EXCEPTION 'UNEXPECTED_RACE_INVARIANTS:%', v;
      END IF;
    END $$;
  `);

  // Replay winner with exact same key (and uppercase offerId!) -> single engagement
  const winner = winners[0];
  const [replaySt, replayBody] = await postgresEngagements(clientPoolA, {
    route: 'offers/accept',
    method: 'POST',
    token: winner.actor.token,
    headers: { 'if-match': `"${winner.issued.offer.version}"`, 'idempotency-key': winner.key },
    body: { offerId: winner.issued.offer.id.toUpperCase(), termsHash: winner.issued.activeVersion.terms_hash },
  });
  assert.equal(replaySt, 200, `uppercase replay failed: ${JSON.stringify(replayBody)}`);
  assert.equal(replayBody.replayed, true);
  assert.equal(replayBody.engagementId, winner.body.engagementId);

  // Same key + changed termsHash -> explicit 409 conflict, still single engagement
  const [diffTermsSt, diffTermsBody] = await postgresEngagements(clientPoolB, {
    route: 'offers/accept',
    method: 'POST',
    token: winner.actor.token,
    headers: { 'if-match': `"${winner.issued.offer.version}"`, 'idempotency-key': winner.key },
    body: { offerId: winner.issued.offer.id, termsHash: shaHex('tampered-terms') },
  });
  assert.equal(diffTermsSt, 409);
  assert.equal(diffTermsBody.error, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY');

  // Same key + changed expectedVersion -> explicit 409 conflict
  const [diffVerSt, diffVerBody] = await postgresEngagements(clientPoolB, {
    route: 'offers/accept',
    method: 'POST',
    token: winner.actor.token,
    headers: { 'if-match': `"${winner.issued.offer.version + 1}"`, 'idempotency-key': winner.key },
    body: { offerId: winner.issued.offer.id, termsHash: winner.issued.activeVersion.terms_hash },
  });
  assert.equal(diffVerSt, 409);
  assert.equal(diffVerBody.error, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY');

  // Distinct key on already-accepted offer -> 409 OFFER_STATE_CONFLICT
  const [newKeySt, newKeyBody] = await postgresEngagements(clientPoolA, {
    route: 'offers/accept',
    method: 'POST',
    token: winner.actor.token,
    headers: { 'if-match': `"${winner.issued.offer.version}"`, 'idempotency-key': 'j14-race-new-key' },
    body: { offerId: winner.issued.offer.id, termsHash: winner.issued.activeVersion.terms_hash },
  });
  assert.equal(newKeySt, 409);
  assert.equal(newKeyBody.error, 'OFFER_STATE_CONFLICT');

  // Headcount cannot shrink below filled_count (1) — invalid input 0 rejected too
  const [shrinkSt] = await postgresEngagements(authPool, {
    route: 'vacancies/headcount',
    method: 'POST',
    token: owner.token,
    body: { opportunityId: oppRace, totalHeadcount: 0 },
  });
  assert.equal(shrinkSt, 400);

  // Distinct available position on the SAME project still works! (Also verify spoofed authMethod is ignored.)
  const [distSt, distBody] = await postgresEngagements(clientPoolB, {
    route: 'offers/accept',
    method: 'POST',
    token: cand2.token,
    headers: { 'if-match': `"${distinct2.offer.version}"`, 'idempotency-key': ' j14-distinct-c2 ' },
    body: { offerId: distinct2.offer.id, termsHash: distinct2.activeVersion.terms_hash, authMethod: 'WEBAUTHN_MFA_SPOOF' },
  });
  assert.equal(distSt, 201, `distinct slot failed: ${JSON.stringify(distBody)}`);
  assert.equal(distBody.state, 'PENDING_ONBOARDING');
  // Replaying with trimmed key returns the exact same engagement (whitespace normalized).
  const [distReplaySt, distReplayBody] = await postgresEngagements(clientPoolA, {
    route: 'offers/accept',
    method: 'POST',
    token: cand2.token,
    headers: { 'if-match': `"${distinct2.offer.version}"`, 'idempotency-key': 'j14-distinct-c2' },
    body: { offerId: distinct2.offer.id, termsHash: distinct2.activeVersion.terms_hash },
  });
  assert.equal(distReplaySt, 200);
  assert.equal(distReplayBody.replayed, true);
  assert.equal(distReplayBody.engagementId, distBody.engagementId);
  await runAdminSql(`
    DO $$
    DECLARE am text;
    BEGIN
      SELECT auth_method INTO am FROM mf_engagements.offer_acceptance WHERE offer_id = '${distinct2.offer.id}';
      IF am IS DISTINCT FROM 'SESSION' THEN RAISE EXCEPTION 'EXPECTED_SERVER_AUTH_METHOD_SESSION:%', am; END IF;
    END $$;
  `);

  // 2) Concurrent same-key acceptance race -> strictly ONE engagement, one 201 + one 200 replayed
  const idemOffer = await draftAndIssue(authPool, owner.token, { applicationId: appIdem, amount: 4000 });
  const [ir1, ir2] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'offers/accept',
      method: 'POST',
      token: cand3.token,
      headers: { 'if-match': `"${idemOffer.offer.version}"`, 'idempotency-key': 'j14-same-key-race' },
      body: { offerId: idemOffer.offer.id, termsHash: idemOffer.activeVersion.terms_hash },
    }),
    postgresEngagements(clientPoolB, {
      route: 'offers/accept',
      method: 'POST',
      token: cand3.token,
      headers: { 'if-match': `"${idemOffer.offer.version}"`, 'idempotency-key': 'j14-same-key-race' },
      body: { offerId: idemOffer.offer.id, termsHash: idemOffer.activeVersion.terms_hash },
    }),
  ]);
  const irStatuses = [ir1[0], ir2[0]].sort();
  assert.deepEqual(irStatuses, [200, 201], `expected [200, 201], got ${JSON.stringify([ir1, ir2])}`);
  assert.equal(ir1[1].engagementId, ir2[1].engagementId);
  await runAdminSql(`
    DO $$
    DECLARE n bigint;
    BEGIN
      SELECT count(*) INTO n FROM mf_engagements.engagement WHERE offer_id = '${idemOffer.offer.id}';
      IF n <> 1 THEN RAISE EXCEPTION 'EXPECTED_SINGLE_ENGAGEMENT:%', n; END IF;
    END $$;
  `);

  // 3) Malformed/overlong idempotency-key, malformed If-Match, outsider/owner forbidden, termsHash mismatch
  const rejOffer = await draftAndIssue(authPool, owner.token, { applicationId: appRej });
  const wdrOffer = await draftAndIssue(authPool, owner.token, { applicationId: appWdr });
  const provOffer = await draftAndIssue(authPool, owner.token, { applicationId: appProv });
  const portOffer = await draftAndIssue(authPool, owner.token, { applicationId: appPort });
  const idRevOffer = await draftAndIssue(authPool, owner.token, { applicationId: appIdRev });
  const dlExpOffer = await draftAndIssue(authPool, owner.token, { applicationId: appDlExp });
  const projRevOffer = await draftAndIssue(authPool, owner.token, { applicationId: appProjRev });

  // Malformed If-Match (invalid, extra quote, int4 overflow, whitespace) must NOT fall back to body.expectedVersion or 500
  for (const badHeader of ['invalid-etag', `"${rejOffer.offer.version}""`, '"999999999999999999"', '   ']) {
    const [badIfMatchSt, badIfMatchBody] = await postgresEngagements(authPool, {
      route: 'offers/accept',
      method: 'POST',
      token: cand1.token,
      headers: { 'if-match': badHeader, 'idempotency-key': 'j14-bad-ifmatch' },
      body: { offerId: rejOffer.offer.id, expectedVersion: rejOffer.offer.version, termsHash: rejOffer.activeVersion.terms_hash },
    });
    assert.equal(badIfMatchSt, 412, `malformed If-Match (${badHeader}) should fail 412, got ${badIfMatchSt} ${JSON.stringify(badIfMatchBody)}`);
  }

  // Control characters (including NUL) in idempotency-key -> 400 (not 500)
  const [ctrlKeySt, ctrlKeyBody] = await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: cand1.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'j14-ctrl\x00key' },
    body: { offerId: rejOffer.offer.id, termsHash: rejOffer.activeVersion.terms_hash },
  });
  assert.equal(ctrlKeySt, 400, `control char key should fail 400, got ${ctrlKeySt} ${JSON.stringify(ctrlKeyBody)}`);
  assert.equal(ctrlKeyBody.error, 'INVALID_IDEMPOTENCY_KEY');

  // Overlong idempotency key (>128 chars) -> 400 (not 500)
  const [longKeySt, longKeyBody] = await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: cand1.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'k'.repeat(129) },
    body: { offerId: rejOffer.offer.id, termsHash: rejOffer.activeVersion.terms_hash },
  });
  assert.equal(longKeySt, 400, `overlong key should fail 400, got ${longKeySt} ${JSON.stringify(longKeyBody)}`);
  assert.equal(longKeyBody.error, 'INVALID_IDEMPOTENCY_KEY');

  // Header vs body idempotency-key mismatch -> 400
  const [hdrBodyMismatchSt, hdrBodyMismatchBody] = await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: cand1.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'key-a' },
    body: { offerId: rejOffer.offer.id, idempotencyKey: 'key-b', termsHash: rejOffer.activeVersion.terms_hash },
  });
  assert.equal(hdrBodyMismatchSt, 400);
  assert.equal(hdrBodyMismatchBody.error, 'INVALID_IDEMPOTENCY_KEY');

  // Owner & outsider cannot accept candidate's offer
  assert.equal((await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: owner.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'j14-owner-accept' },
    body: { offerId: rejOffer.offer.id, termsHash: rejOffer.activeVersion.terms_hash },
  }))[0], 403);
  assert.equal((await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: outsider.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'j14-out-accept' },
    body: { offerId: rejOffer.offer.id, termsHash: rejOffer.activeVersion.terms_hash },
  }))[0], 403);

  // Wrong termsHash -> 409 TERMS_HASH_MISMATCH
  const [badHashSt, badHashBody] = await postgresEngagements(authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: cand1.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'j14-bad-hash' },
    body: { offerId: rejOffer.offer.id, termsHash: shaHex('wrong-terms') },
  });
  assert.equal(badHashSt, 409);
  assert.equal(badHashBody.error, 'TERMS_HASH_MISMATCH');

  // 4) Mutate proofs/applications/deadline/vault AFTER issue and verify accept_offer blocks EVERY one!
  await runAdminSql(`
    SELECT set_config('manfund.account_id', '${owner.accountId}', true);
    UPDATE mf_hiring.application SET status = 'REJECTED', human_actor_id = '${owner.accountId}', decided_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = '${appRej}';
    SELECT set_config('manfund.account_id', '${cand2.accountId}', true);
    UPDATE mf_hiring.application SET status = 'WITHDRAWN', decided_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = '${appWdr}';
    UPDATE mf_hiring.qualification SET status = 'REVOKED' WHERE id = '${provAssessId}';
    UPDATE mf_profile.portfolio_item SET scan_status = 'FLAGGED' WHERE id = '${portItemId}';
    UPDATE mf_hiring.qualification SET status = 'REVOKED' WHERE id = '${candIdQualId}';
    UPDATE mf_opportunities.project SET publisher_verified = false, evidence_status = 'CORRECTION' WHERE id = '${projGateId}';
  `);

  const [rejSt, rejErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand1.token,
    headers: { 'if-match': `"${rejOffer.offer.version}"`, 'idempotency-key': 'j14-gate-rej' },
    body: { offerId: rejOffer.offer.id, termsHash: rejOffer.activeVersion.terms_hash },
  });
  assert.equal(rejSt, 409, `rejected app must block accept, got ${rejSt} ${JSON.stringify(rejErr)}`);
  assert.equal(rejErr.error, 'APPLICATION_NOT_SELECTED');

  const [wdrSt, wdrErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand2.token,
    headers: { 'if-match': `"${wdrOffer.offer.version}"`, 'idempotency-key': 'j14-gate-wdr' },
    body: { offerId: wdrOffer.offer.id, termsHash: wdrOffer.activeVersion.terms_hash },
  });
  assert.equal(wdrSt, 409, `withdrawn app must block accept, got ${wdrSt} ${JSON.stringify(wdrErr)}`);
  assert.equal(wdrErr.error, 'APPLICATION_NOT_SELECTED');

  const [provSt, provErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand3.token,
    headers: { 'if-match': `"${provOffer.offer.version}"`, 'idempotency-key': 'j14-gate-prov' },
    body: { offerId: provOffer.offer.id, termsHash: provOffer.activeVersion.terms_hash },
  });
  assert.equal(provSt, 409, `revoked provisional assessment must block accept, got ${provSt} ${JSON.stringify(provErr)}`);
  assert.equal(provErr.error, 'PROVISIONAL_CANDIDATE_UNRESOLVED');

  const [portSt, portErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand3.token,
    headers: { 'if-match': `"${portOffer.offer.version}"`, 'idempotency-key': 'j14-gate-port' },
    body: { offerId: portOffer.offer.id, termsHash: portOffer.activeVersion.terms_hash },
  });
  assert.equal(portSt, 409, `flagged portfolio item must block accept, got ${portSt} ${JSON.stringify(portErr)}`);
  assert.equal(portErr.error, 'CANDIDATE_ELIGIBILITY_REVOKED');

  const [idRevSt, idRevErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand4.token,
    headers: { 'if-match': `"${idRevOffer.offer.version}"`, 'idempotency-key': 'j14-gate-id' },
    body: { offerId: idRevOffer.offer.id, termsHash: idRevOffer.activeVersion.terms_hash },
  });
  assert.equal(idRevSt, 409, `revoked ID must block accept, got ${idRevSt} ${JSON.stringify(idRevErr)}`);
  assert.equal(idRevErr.error, 'CANDIDATE_ID_REVOKED_OR_EXPIRED');

  const [projRevSt, projRevErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand1.token,
    headers: { 'if-match': `"${projRevOffer.offer.version}"`, 'idempotency-key': 'j14-gate-proj' },
    body: { offerId: projRevOffer.offer.id, termsHash: projRevOffer.activeVersion.terms_hash },
  });
  assert.equal(projRevSt, 409, `revoked project proof must block accept, got ${projRevSt} ${JSON.stringify(projRevErr)}`);
  assert.equal(projRevErr.error, 'PROJECT_VERIFICATION_REVOKED');

  // Re-grant cand4 ID, expire offer deadline via a brand-new immutable version row on dlExpOffer
  await runAdminSql(`
    UPDATE mf_hiring.qualification SET status = 'VERIFIED' WHERE id = '${candIdQualId}';
    ALTER TABLE mf_engagements.offer_version DISABLE TRIGGER trg_offer_version_immutable;
    UPDATE mf_engagements.offer_version SET deadline_utc = clock_timestamp() - interval '5 minutes' WHERE id = '${dlExpOffer.activeVersion.id}';
    ALTER TABLE mf_engagements.offer_version ENABLE TRIGGER trg_offer_version_immutable;
  `);
  const [dlExpSt, dlExpErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand4.token,
    headers: { 'if-match': `"${dlExpOffer.offer.version}"`, 'idempotency-key': 'j14-gate-deadline' },
    body: { offerId: dlExpOffer.offer.id, termsHash: dlExpOffer.activeVersion.terms_hash },
  });
  assert.equal(dlExpSt, 409, `expired offer deadline must block accept, got ${dlExpSt} ${JSON.stringify(dlExpErr)}`);
  assert.equal(dlExpErr.error, 'OFFER_DEADLINE_EXPIRED');

  // Vault moved out of READY -> 409 VAULT_NOT_READY
  await runAdminSql(`
    UPDATE mf_opportunities.project SET publisher_verified = true, evidence_status = 'APPROVED' WHERE id = '${projGateId}';
    UPDATE mf_vault.studio_vault SET status = 'SUSPENDED' WHERE id = '${vaultGateId}';
  `);
  const [vNotReadySt, vNotReadyErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand1.token,
    headers: { 'if-match': `"${projRevOffer.offer.version}"`, 'idempotency-key': 'j14-gate-vault' },
    body: { offerId: projRevOffer.offer.id, termsHash: projRevOffer.activeVersion.terms_hash },
  });
  assert.equal(vNotReadySt, 409);
  assert.equal(vNotReadyErr.error, 'VAULT_NOT_READY');

  // 5) Compensation variance (single-sided advertised_min=5000, max=NULL) + stale late edit (412 STALE_VERSION)
  const [revD1St, revD1] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: {
      applicationId: appRev, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4200, payBasis: 'DAY',
      dutiesSummary: 'Production design concepting', termsText: 'Initial draft terms v1 for art department.',
    },
  });
  assert.equal(revD1St, 201);
  const [revDet1St, revDet1] = await postgresEngagements(authPool, {
    route: 'offers/detail', method: 'GET', token: owner.token, params: new URLSearchParams({ id: revD1.offer.id }),
  });
  assert.equal(revDet1St, 200);
  assert.equal(revDet1.offer.comparison.advertised.min, 5000);
  assert.equal(revDet1.offer.comparison.negotiated.amount, 4200);
  assert.equal(revDet1.offer.comparison.variance, 'BELOW_RANGE');

  // First revision succeeds (v1 -> v2)
  const [revD2St, revD2] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    headers: { 'if-match': '"1"' },
    body: {
      applicationId: appRev, offerId: revD1.offer.id, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5500, payBasis: 'DAY',
      dutiesSummary: 'Production design concepting and build', termsText: 'Revised draft terms v2 for art department.',
    },
  });
  assert.equal(revD2St, 200);
  assert.equal(revD2.offer.version, 2);

  // Late edit using stale version 1 -> 412 STALE_VERSION, v2 preserved untouched!
  const [staleEditSt, staleEditErr] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    headers: { 'if-match': '"1"' },
    body: {
      applicationId: appRev, offerId: revD1.offer.id, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4800, payBasis: 'DAY',
      dutiesSummary: 'Stale tab edit duties', termsText: 'Stale tab edit terms text that must NOT overwrite v2.',
    },
  });
  assert.equal(staleEditSt, 412);
  assert.equal(staleEditErr.error, 'STALE_VERSION');

  const [, revDetAfter] = await postgresEngagements(authPool, {
    route: 'offers/detail', method: 'GET', token: owner.token, params: new URLSearchParams({ id: revD1.offer.id }),
  });
  assert.equal(revDetAfter.offer.version, 2);
  assert.equal(revDetAfter.activeVersion.terms_text, 'Revised draft terms v2 for art department.');
  assert.equal(revDetAfter.offer.comparison.negotiated.amount, 5500);
  assert.equal(revDetAfter.offer.comparison.variance, 'WITHIN_RANGE');

  // 6) Owner revising an ISSUED offer moves it back to DRAFT and invalidates prior candidate acceptance preview.
  const [issueRevSt, issueRev] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    headers: { 'if-match': '"2"' },
    body: {
      offerId: revD1.offer.id,
      localDeadline: '2028-02-20T18:00',
      deadlineTimezone: 'Asia/Kolkata',
      deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
    },
  });
  assert.equal(issueRevSt, 200);
  const oldIssuedVer = issueRev.offer.version;
  const oldIssuedHash = issueRev.activeVersion.terms_hash;
  const [reReviseSt, reRevise] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    headers: { 'if-match': `"${oldIssuedVer}"` },
    body: {
      applicationId: appRev, offerId: revD1.offer.id, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5800, payBasis: 'DAY',
      dutiesSummary: 'Production design updated after issue', termsText: 'Revised draft terms v3 invalidating prior issued offer.',
    },
  });
  assert.equal(reReviseSt, 200);
  assert.equal(reRevise.offer.status, 'DRAFT');
  const [staleAcceptAfterRevSt, staleAcceptAfterRevErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: cand4.token,
    headers: { 'if-match': `"${oldIssuedVer}"`, 'idempotency-key': 'j14-accept-after-revise' },
    body: { offerId: revD1.offer.id, termsHash: oldIssuedHash },
  });
  assert.equal(staleAcceptAfterRevSt, 409);
  assert.equal(staleAcceptAfterRevErr.error, 'OFFER_STATE_CONFLICT');

  // 7) Direct concurrent race: accept_offer vs decide_application(REJECTED) serializes cleanly without deadlock
  const [reissueRevSt, reissueRev] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    headers: { 'if-match': `"${reRevise.offer.version}"` },
    body: {
      offerId: revD1.offer.id,
      localDeadline: '2028-02-20T18:00',
      deadlineTimezone: 'Asia/Kolkata',
      deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
    },
  });
  assert.equal(reissueRevSt, 200);
  const [raceAccRes, raceDecRes] = await Promise.all([
    postgresEngagements(clientPoolA, {
      route: 'offers/accept', method: 'POST', token: cand4.token,
      headers: { 'if-match': `"${reissueRev.offer.version}"`, 'idempotency-key': 'j14-race-decide' },
      body: { offerId: revD1.offer.id, termsHash: reissueRev.activeVersion.terms_hash },
    }),
    (async () => {
      const cli = await clientPoolB.connect();
      try {
        await cli.query('BEGIN');
        await cli.query("SELECT set_config('manfund.account_id', $1, true)", [owner.accountId]);
        const r = await cli.query("SELECT mf_hiring.decide_application($1::uuid, 'REJECTED', 1, 'Role direction changed before acceptance.', '', '', 'NOT_SELECTED', false) AS d", [appRev]);
        await cli.query('COMMIT');
        return { ok: true, status: r.rows[0].d.status };
      } catch (err) {
        await cli.query('ROLLBACK').catch(() => {});
        return { ok: false, error: err.message };
      } finally {
        cli.release();
      }
    })(),
  ]);
  assert.equal(raceDecRes.ok, true, `decide_application failed unexpectedly: ${JSON.stringify(raceDecRes)}`);
  if (raceAccRes[0] === 409) {
    assert.equal(raceAccRes[1].error, 'APPLICATION_NOT_SELECTED');
  } else {
    assert.equal(raceAccRes[0], 201, `unexpected accept outcome during decide race: ${JSON.stringify(raceAccRes)}`);
  }

  // 8) Direct SQL control-char check on accept_offer (real mf_auth connection) + role isolation for mf_probe / mf_processor
  let sqlCtrlDenied = false;
  try {
    await clientPoolA.query(
      "SELECT mf_engagements.accept_offer($1, $2::uuid, 1, $3, 'bad' || chr(10) || 'key', $4, 'SPOOFED')",
      [sha(cand4.token), revD1.offer.id, shaHex('x'), shaHex('y')],
    );
  } catch (err) {
    sqlCtrlDenied = String(err?.message || '').includes('INVALID_IDEMPOTENCY_KEY');
  }
  assert.equal(sqlCtrlDenied, true, 'direct SQL accept_offer must reject control chars in idempotency key');

  for (const role of ['mf_probe', 'mf_processor']) {
    let denied = false;
    try {
      await runAdminSql(`SET ROLE ${role}; SELECT mf_engagements.accept_offer(decode('00','hex'), '${revD1.offer.id}'::uuid, 1, '${shaHex('x')}', 'k', '${shaHex('y')}', 'SESSION');`);
    } catch {
      denied = true;
    }
    assert.equal(denied, true, `${role} must be denied mf_engagements.accept_offer`);
  }
});
