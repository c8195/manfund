import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresPilot } from '../packages/pilot/postgres-pilot.mjs';
import { postgresGovernance } from '../packages/governance/postgres-governance.mjs';

const sha = v => createHash('sha256').update(v).digest();

function makeActor(opts) {
  return { accountId: randomUUID(), sessionId: randomUUID(), token: randomBytes(24).toString('base64url'), ...opts };
}

function buildSeed(a) {
  const sub = `b09-${randomUUID().slice(0, 8)}`;
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  return `
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
      VALUES ('${a.accountId}', '${a.email}', now(), now(), true, 'ACTIVE');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
      VALUES ('${issuer}', '${sub}', '${a.accountId}', 'manfund-web', now() + interval '1 day');
    INSERT INTO mf_identity.session(id, token_sha256, account_id, issuer, subject, audience, epoch, expires_at)
      VALUES ('${a.sessionId}', decode('${sha(a.token).toString('hex')}', 'hex'), '${a.accountId}', '${issuer}', '${sub}', 'manfund-web', 1, now() + interval '1 day');
    INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical)
      VALUES ('${a.accountId}', '${a.handle}');
    INSERT INTO mf_profile.person_profile(account_id, stage_name, bio)
      VALUES ('${a.accountId}', '${a.stageName}', 'Synthetic B09 test account');
    ${a.mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${a.sessionId}', '${a.accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

test('B09 T14 end-to-end: 5/8 -> replay 5/8 -> pending 9th 5/9 -> reversal -> zero=UNDEFINED -> kill-switch auto-stop', async t => {
  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 2 });
  authPool.on('error', () => {});
  t.after(() => authPool.end().catch(() => {}));
  const runAdminSql = async text => {
    db.stop();
    await authPool.end().catch(() => {});
    try {
      return db.sql(`BEGIN;\n${text}\nCOMMIT;`);
    } finally {
      db.start();
      authPool = new Pool({ ...db.authPool.options, max: 2 });
      authPool.on('error', () => {});
    }
  };

  const op1 = makeActor({ email: 'op1.b09@example.invalid', stageName: 'Operator 1', handle: 'op1_b09', mfa: true });
  const op2 = makeActor({ email: 'op2.b09@example.invalid', stageName: 'Operator 2', handle: 'op2_b09', mfa: true });
  const cand = makeActor({ email: 'cand.b09@example.invalid', stageName: 'Crew 1', handle: 'crew1_b09', mfa: true });
  const privHeaders = { 'x-mf-privileged-session': '1', 'x-mf-client-surface': 'web' };

  const projectIds = Array.from({ length: 9 }, () => randomUUID());
  const mockProjId = randomUUID();
  const engIds = [];
  const seedParts = [op1, op2, cand].map(buildSeed);
  const projSql = [...projectIds, mockProjId].map((pid, idx) =>
    `INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language)
     VALUES ('${pid}', '${op1.accountId}', 'Pilot Prod ${idx + 1}', 'film', 'Hyderabad', 'te');`
  ).join('\n');

  // Seed 5 completed MEMBER_READY engagements + MemberReady.v1 outbox events on projects 1..5
  const readySql = [];
  for (let i = 0; i < 5; i += 1) {
    const pid = projectIds[i];
    const oid = randomUUID();
    const vid = randomUUID();
    const aid = randomUUID();
    const ofid = randomUUID();
    const ovid = randomUUID();
    const oaid = randomUUID();
    const eid = randomUUID();
    engIds.push(eid);
    readySql.push(`
      INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, status)
        VALUES ('${oid}', '${pid}', '${op1.accountId}', 'Camera', 'cinematographer', 'AC', 'te', 'Hyderabad', 'CONTRACT', 'UNPAID', 'PUBLISHED');
      INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
        VALUES ('${vid}', '${pid}', '${op1.accountId}', 'READY', true, true);
      INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status)
        VALUES ('${aid}', '${oid}', '${pid}', '${op1.accountId}', '${cand.accountId}', 'CLEARED_PORTFOLIO', 'SUBMITTED');
      INSERT INTO mf_engagements.offer(id, application_id, opportunity_id, project_id, owner_id, candidate_id, department, role_title, advertised_pay_status, status)
        VALUES ('${ofid}', '${aid}', '${oid}', '${pid}', '${op1.accountId}', '${cand.accountId}', 'Camera', 'AC', 'UNPAID', 'ACCEPTED');
      INSERT INTO mf_engagements.offer_version(id, offer_id, version_number, engagement_type, negotiated_pay_status, duties_summary, terms_text, terms_hash, created_by)
        VALUES ('${ovid}', '${ofid}', 1, 'CONTRACT', 'UNPAID', 'AC duties', 'Synthetic terms for pilot test.', repeat('a', 64), '${op1.accountId}');
      INSERT INTO mf_engagements.offer_acceptance(id, offer_id, offer_version_id, candidate_id, terms_hash, accepted_offer_version, idempotency_key)
        VALUES ('${oaid}', '${ofid}', '${ovid}', '${cand.accountId}', repeat('a', 64), 1, 'idem-${i}');
      INSERT INTO mf_engagements.engagement(id, offer_acceptance_id, offer_id, application_id, opportunity_id, project_id, vault_id, owner_id, candidate_id, department, role_title, state, current_step, deadline_local, deadline_timezone, deadline_utc, owner_approved_ready_at, member_ready_at)
        VALUES ('${eid}', '${oaid}', '${ofid}', '${aid}', '${oid}', '${pid}', '${vid}', '${op1.accountId}', '${cand.accountId}', 'Camera', 'AC', 'MEMBER_READY', 8, '2027-01-10T18:00', 'Asia/Kolkata', now()+interval '10 days', now(), now());
      INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
        VALUES ('member.ready:${eid}', 'MemberReady.v1', jsonb_build_object('engagementId', '${eid}', 'projectId', '${pid}'));
    `);
  }

  await runAdminSql(`${seedParts.join('\n')}\n
    -- 0036 MF-123: Real DB-backed timed capabilities for pilot operators ONLY (cand has NONE!).
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
      VALUES
        ('${op1.accountId}', 'pilot', now() - interval '1 minute', now() + interval '1 hour'),
        ('${op1.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
        ('${op2.accountId}', 'pilot', now() - interval '1 minute', now() + interval '1 hour'),
        ('${op2.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour');
    ${projSql}\n${readySql.join('\n')}`);

  const buildSha = '3ed19fa';
  const obsStart = new Date(Date.now() - 86400_000).toISOString();
  const obsEnd = new Date(Date.now() + 60 * 86400_000).toISOString();

  // MF-123: Spoofing x-mf-privileged-session header as cand (with fresh MFA!) MUST FAIL 403!
  const [spoofPilotSt] = await postgresPilot(authPool, {
    route: 'cohorts', method: 'POST', token: cand.token, headers: privHeaders,
    body: { name: 'Spoof Cohort', buildSha, observationStartUtc: obsStart, observationEndUtc: obsEnd },
  });
  assert.equal(spoofPilotSt, 403);

  await t.test('ordinary MFA session cannot read privileged pilot telemetry', async () => {
    const [status] = await postgresPilot(authPool, { route: 'overview', method: 'GET', token: cand.token });
    assert.equal(status, 403);
  });

  await t.test('invalid pilot mutation returns its connection outside a transaction', async () => {
    const [status] = await postgresPilot(authPool, {
      route: 'cohorts/enroll', method: 'POST', token: op1.token, body: {},
    });
    assert.equal(status, 400);
    const { rows } = await authPool.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE usename = current_user AND state = 'idle in transaction'");
    assert.equal(rows[0].count, 0);
  });

  // Kill-switch starts HARD-STOPPED (no release gate approvals, no recovery check)
  const [ks0St, ks0] = await postgresPilot(authPool, { route: 'kill-switch', method: 'GET', params: new URLSearchParams({ buildSha }) });
  assert.equal(ks0St, 403);
  assert.equal(ks0.enrollmentPermitted, false);

  // Zero-denominator cohort returns UNDEFINED (ratio_pct = null)
  const [emptyCSt, emptyC] = await postgresPilot(authPool, {
    route: 'cohorts', method: 'POST', token: op1.token, headers: privHeaders,
    body: { name: 'Empty Cohort', buildSha, observationStartUtc: obsStart, observationEndUtc: obsEnd },
  });
  assert.equal(emptyCSt, 201);
  const [zeroSt, zero] = await postgresPilot(authPool, {
    route: 'cohorts/score', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: emptyC.cohort.id },
  });
  assert.equal(zeroSt, 200);
  assert.equal(zero.label, 'UNDEFINED');
  assert.equal(zero.snapshot.ratio_pct, null);

  // Enroll 8 live productions + 1 synthetic production -> 5/8 (62.50% PASS)
  const [, c1] = await postgresPilot(authPool, {
    route: 'cohorts', method: 'POST', token: op1.token, headers: privHeaders,
    body: { name: 'Pilot Cohort 1', buildSha, observationStartUtc: obsStart, observationEndUtc: obsEnd },
  });
  await t.test('closed release gate blocks enrollment without changing the denominator', async () => {
    const [status] = await postgresPilot(authPool, {
      route: 'cohorts/enroll', method: 'POST', token: op1.token,
      body: { cohortId: c1.cohort.id, projectId: projectIds[0], isSynthetic: false },
    });
    assert.equal(status, 403);
    const [, unchanged] = await postgresPilot(authPool, {
      route: 'cohorts/score', method: 'POST', token: op1.token, body: { cohortId: c1.cohort.id },
    });
    assert.equal(unchanged.snapshot.denominator, 0);
  });
  // Explicit proof belongs to this disposable fixture; no owner release is enabled.
  await postgresGovernance(authPool, { route: 'release/gate', method: 'POST', token: op1.token, headers: privHeaders, body: { buildSha, enrollmentEnabled: true } });
  await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: op1.token, headers: privHeaders, body: { buildSha, roleLabel: 'Fixture owner' } });
  await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: op2.token, headers: privHeaders, body: { buildSha, roleLabel: 'Fixture reviewer' } });
  await postgresPilot(authPool, { route: 'recovery-checks', method: 'POST', token: op1.token, headers: privHeaders, body: { measuredRtoMs: 1848, tombstonesVerified: true, notes: 'Synthetic fixture recovery proof' } });
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await postgresPilot(authPool, { route: 'cohorts/enroll', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id, projectId: projectIds[i], isSynthetic: false } }))[0], 201);
  }
  assert.equal((await postgresPilot(authPool, { route: 'cohorts/enroll', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id, projectId: mockProjId, isSynthetic: true } }))[0], 201);

  const [, s1] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id } });
  assert.equal(s1.snapshot.numerator, 5);
  assert.equal(s1.snapshot.denominator, 8);
  assert.equal(s1.snapshot.passed_60pct, true);
  assert.equal(s1.snapshot.excluded_synthetic_count, 1);

  // T14: Duplicate MemberReady.v1 event replay -> STILL 5/8!
  await runAdminSql(`INSERT INTO mf_platform.outbox_event(event_id, event_type, payload) VALUES ('member.ready.dup', 'MemberReady.v1', jsonb_build_object('engagementId', '${engIds[0]}', 'projectId', '${projectIds[0]}'));`);
  const [, s2] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id } });
  assert.equal(s2.snapshot.version_number, s1.snapshot.version_number + 1);
  assert.equal(s2.snapshot.numerator, 5);
  assert.equal(s2.snapshot.denominator, 8);

  // T14: Enroll 9th pending production -> 5/9 (55.56% < 60%!)
  assert.equal((await postgresPilot(authPool, { route: 'cohorts/enroll', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id, projectId: projectIds[8], isSynthetic: false } }))[0], 201);
  const [, s3] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id } });
  assert.equal(s3.snapshot.numerator, 5);
  assert.equal(s3.snapshot.denominator, 9);
  assert.equal(s3.snapshot.passed_60pct, false);

  // Adjudication reversal drops numerator to 4/9 without removing production!
  assert.equal((await postgresPilot(authPool, { route: 'cohorts/reversal', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id, engagementId: engIds[0], reason: 'Disputed completion adjudicated' } }))[0], 201);
  const [, s4] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: op1.token, headers: privHeaders, body: { cohortId: c1.cohort.id } });
  assert.equal(s4.snapshot.numerator, 4);
  assert.equal(s4.snapshot.denominator, 9);

  // Cost ledger records ₹0 baseline cleanly
  assert.equal((await postgresPilot(authPool, { route: 'costs', method: 'POST', token: op1.token, headers: privHeaders, body: { serviceName: 'PostgreSQL 19 local', tier: 'Self-hosted Free', monthlyCostInr: 0, freeLimitNote: 'Local synthetic hardware' } }))[0], 201);

  // Kill-switch turns PERMITTED only when gate OPEN (2 approvals) + recovery check FRESH + 0 open leaks!
  await postgresGovernance(authPool, { route: 'release/gate', method: 'POST', token: op1.token, headers: privHeaders, body: { buildSha, enrollmentEnabled: true } });
  await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: op1.token, headers: privHeaders, body: { buildSha, roleLabel: 'Founder' } });
  await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: op2.token, headers: privHeaders, body: { buildSha, roleLabel: 'Security Lead' } });
  await postgresPilot(authPool, { route: 'recovery-checks', method: 'POST', token: op1.token, headers: privHeaders, body: { measuredRtoMs: 2099, tombstonesVerified: true, notes: 'backup-restore drill' } });

  const [ksOkSt, ksOk] = await postgresPilot(authPool, { route: 'kill-switch', method: 'GET', params: new URLSearchParams({ buildSha }) });
  assert.equal(ksOkSt, 200);
  assert.equal(ksOk.enrollmentPermitted, true);

  // Open HIGH leak incident (no project -> stays OPEN) immediately triggers kill-switch HARD-STOP!
  await postgresGovernance(authPool, { route: 'incidents/leak', method: 'POST', token: op1.token, headers: privHeaders, body: { severity: 'HIGH', dataCategory: 'VAULT_PREVIEW', summary: 'Active simulated leak triggers kill-switch' } });
  const [ksStopSt, ksStop] = await postgresPilot(authPool, { route: 'kill-switch', method: 'GET', params: new URLSearchParams({ buildSha }) });
  assert.equal(ksStopSt, 403);
  assert.ok(ksStop.stopReasons.includes('OPEN_LEAK_INCIDENT'));
  await t.test('leak stop blocks API and direct RPC enrollment', async () => {
    const [status, denied] = await postgresPilot(authPool, {
      route: 'cohorts/enroll', method: 'POST', token: op1.token,
      body: { cohortId: emptyC.cohort.id, projectId: projectIds[0], isSynthetic: false },
    });
    assert.equal(status, 403);
    assert.ok(denied.stopReasons.includes('OPEN_LEAK_INCIDENT'));
    const { rows } = await authPool.query('SELECT mf_pilot.enroll_production($1, $2::uuid, $3::uuid, false) AS data', [sha(op1.token), emptyC.cohort.id, projectIds[0]]);
    assert.equal(rows[0].data.denied, true);
    const [, unchanged] = await postgresPilot(authPool, {
      route: 'cohorts/score', method: 'POST', token: op1.token, body: { cohortId: emptyC.cohort.id },
    });
    assert.equal(unchanged.snapshot.denominator, 0);
  });
});
