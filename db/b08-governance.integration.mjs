import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresGovernance } from '../packages/governance/postgres-governance.mjs';

const sha = v => createHash('sha256').update(v).digest();

function makeActor(opts) {
  return { accountId: randomUUID(), sessionId: randomUUID(), token: randomBytes(24).toString('base64url'), ...opts };
}

function buildSeed(a) {
  const sub = `b08-${randomUUID().slice(0, 8)}`;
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
      VALUES ('${a.accountId}', '${a.stageName}', 'Synthetic B08 test account');
    ${a.mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${a.sessionId}', '${a.accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

test('B08 T11/T12 governance end-to-end: privacy export, rate limit, whistleblower conflict exclusion, moderation appeal, spoofed web header, leak incident, budget & beta gate', async t => {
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

  const owner = makeActor({ email: 'owner.b08@example.invalid', stageName: 'Owner', handle: 'owner_b08', mfa: true });
  const cand = makeActor({ email: 'cand.b08@example.invalid', stageName: 'Candidate', handle: 'cand_b08', mfa: false });
  const mod1 = makeActor({ email: 'mod1.b08@example.invalid', stageName: 'Moderator 1', handle: 'mod1_b08', mfa: true });
  const mod2 = makeActor({ email: 'mod2.b08@example.invalid', stageName: 'Moderator 2', handle: 'mod2_b08', mfa: true });

  const projectId = randomUUID();
  const oppId = randomUUID();
  const appId = randomUUID();
  const vaultId = randomUUID();
  const retCaseId = randomUUID();

  await runAdminSql(`
    ${[owner, cand, mod1, mod2].map(buildSeed).join('\n')}
    -- 0036 MF-123: Real DB-backed timed capabilities (zero client header trust!).
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
      VALUES
        ('${mod1.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
        ('${mod2.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
        ('${owner.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${projectId}', '${owner.accountId}', 'B08 Film', 'film', 'Hyderabad', 'te', true, true, 'APPROVED');
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, status)
      VALUES ('${oppId}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'AC Call', 'te', 'Hyderabad', 'CONTRACT', 'UNPAID', 'PUBLISHED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES ('${vaultId}', '${projectId}', '${owner.accountId}', 'READY', true, true);
    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, contact_consent_email, status)
      VALUES ('${appId}', '${oppId}', '${projectId}', '${owner.accountId}', '${cand.accountId}', 'PROVISIONAL_PENDING_REVIEW', true, 'SUBMITTED');
    INSERT INTO mf_hiring.inquiry_message(id, application_id, owner_id, applicant_id, sender_id, body)
      VALUES ('${randomUUID()}', '${appId}', '${owner.accountId}', '${cand.accountId}', '${owner.accountId}', 'Private owner message must NOT enter candidate export'),
             ('${randomUUID()}', '${appId}', '${owner.accountId}', '${cand.accountId}', '${cand.accountId}', 'Candidate own sent message');
    INSERT INTO mf_governance.evidence_retention_case(id, account_id, evidence_class, subject_ref, expires_at)
      VALUES ('${retCaseId}', '${cand.accountId}', 'GOV_ID_RAW', 'ref-001', clock_timestamp() + interval '1 day');
  `);

  // MF-183: Public transparency policy works signed out
  const [trSt, tr] = await postgresGovernance(authPool, { route: 'transparency', method: 'GET' });
  assert.equal(trSt, 200);
  assert.ok(tr.policies.length >= 4);

  // MF-013: Queue export -> withdraw optional sharing -> regenerate export -> verify current rights & zero owner private msg!
  const [expQSt, expQ] = await postgresGovernance(authPool, {
    route: 'privacy/requests', method: 'POST', token: cand.token, body: { kind: 'EXPORT' },
  });
  assert.equal(expQSt, 201);
  assert.equal(expQ.request.status, 'QUEUED');
  assert.equal((await postgresGovernance(authPool, { route: 'privacy/requests', method: 'POST', token: cand.token, body: { kind: 'WITHDRAW_SHARING' } }))[0], 201);
  const [expCSt, expC] = await postgresGovernance(authPool, {
    route: 'privacy/export/complete', method: 'POST', token: cand.token, body: { requestId: expQ.request.id },
  });
  assert.equal(expCSt, 200);
  assert.equal(expC.request.export_payload.applications[0].contactConsentEmail, false);
  assert.equal(expC.request.export_payload.ownMessagesSent.length, 1);
  assert.ok(!JSON.stringify(expC.request.export_payload).includes('Private owner message'));

  // MF-176: 7-day appeal hold then purge
  const [holdSt, held] = await postgresGovernance(authPool, {
    route: 'privacy/retention', method: 'POST', token: cand.token, body: { caseId: retCaseId, action: 'APPEAL_HOLD' },
  });
  assert.equal(holdSt, 200);
  assert.equal(held.retentionCase.status, 'APPEAL_HELD');
  const [purgeSt, purged] = await postgresGovernance(authPool, {
    route: 'privacy/retention', method: 'POST', token: cand.token, body: { caseId: retCaseId, action: 'RESOLVE_PURGE' },
  });
  assert.equal(purgeSt, 200);
  assert.equal(purged.retentionCase.status, 'PURGED');

  // MF-016: Sliding-window rate limit returns 429 + retryAfterSeconds for cand while mod1 retains access!
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await postgresGovernance(authPool, { route: 'rate-limit/check', method: 'POST', token: cand.token, body: { bucket: 'otp', accountLimit: 2, networkLimit: 20, windowSeconds: 60 } }))[0], 200);
  }
  const [rlSt, rl] = await postgresGovernance(authPool, { route: 'rate-limit/check', method: 'POST', token: cand.token, body: { bucket: 'otp', accountLimit: 2, networkLimit: 20, windowSeconds: 60 } });
  assert.equal(rlSt, 429);
  assert.ok(rl.retryAfterSeconds >= 1);
  assert.equal((await postgresGovernance(authPool, { route: 'rate-limit/check', method: 'POST', token: mod1.token, body: { bucket: 'otp', accountLimit: 2, networkLimit: 20, windowSeconds: 60 } }))[0], 200);

  // MF-123: Spoofing x-client: web header with ordinary token DENIED (403) + durable DENY audit logged!
  const [spoofSt, spoofErr] = await postgresGovernance(authPool, {
    route: 'whistleblower/queue', method: 'GET', token: cand.token, headers: { 'x-client': 'web' },
  });
  assert.equal(spoofSt, 403);
  assert.equal(spoofErr.error, 'SPOOFED_WEB_HEADER_DENIED');
  await runAdminSql(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM mf_platform.audit_event WHERE action='admin.access' AND result='DENY') THEN RAISE EXCEPTION 'MISSING_PRIV_DENY_AUDIT'; END IF; END $$;`);

  // MF-055 / MF-151: Whistleblower report naming owner is HIDDEN from owner even with privileged web + MFA, visible to independent mod1!
  const [wbSt, wb] = await postgresGovernance(authPool, {
    route: 'whistleblower/report', method: 'POST',
    body: { accusedAccountId: owner.accountId, projectId, category: 'MISLEADING_ROLE', summary: 'Synthetic report naming the production owner.' },
  });
  assert.equal(wbSt, 201);
  assert.match(wb.receiptCode, /^\d{4}-\d{4}-\d{4}-\d{4}$/);

  const [luSt, lu] = await postgresGovernance(authPool, { route: 'whistleblower/lookup', method: 'POST', body: { receiptCode: wb.receiptCode } });
  assert.equal(luSt, 200);
  assert.equal(lu.status, 'OPEN');

  const privHeaders = { 'x-mf-privileged-session': '1', 'x-mf-client-surface': 'web' };
  const [ownerQSt, ownerQ] = await postgresGovernance(authPool, { route: 'whistleblower/queue', method: 'GET', token: owner.token, headers: privHeaders });
  assert.equal(ownerQSt, 200);
  assert.equal(ownerQ.reports.length, 0, 'Accused project owner must NOT see report naming them');

  const [modQSt, modQ] = await postgresGovernance(authPool, { route: 'whistleblower/queue', method: 'GET', token: mod1.token, headers: privHeaders });
  assert.equal(modQSt, 200);
  assert.equal(modQ.reports.length, 1);

  // MF-056: Moderation HIDE by mod1 ACTUALLY hides opportunity from public_search_opportunities!
  const [hideSt, hideRes] = await postgresGovernance(authPool, {
    route: 'moderation/hide', method: 'POST', token: mod1.token, headers: privHeaders,
    body: { targetType: 'OPPORTUNITY', targetId: oppId, targetRevision: 1, reason: 'Temporary review hold', classifierSuggestion: 'low_conf_spam' },
  });
  assert.equal(hideSt, 201);
  await runAdminSql(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM mf_opportunities.public_search_opportunities WHERE id='${oppId}') THEN RAISE EXCEPTION 'HIDDEN_OPP_STILL_IN_SEARCH'; END IF; END $$;`);
  const [apSt, ap] = await postgresGovernance(authPool, {
    route: 'moderation/appeal', method: 'POST', token: owner.token,
    body: { actionId: hideRes.action.id, reason: 'Authorized legitimate crew call.' },
  });
  assert.equal(apSt, 201);
  assert.equal((await postgresGovernance(authPool, {
    route: 'moderation/appeal/decide', method: 'POST', token: mod1.token, headers: privHeaders,
    body: { appealId: ap.appeal.id, decision: 'UPHELD', note: 'Self review attempt' },
  }))[0], 403);
  const [revSt, rev] = await postgresGovernance(authPool, {
    route: 'moderation/appeal/decide', method: 'POST', token: mod2.token, headers: privHeaders,
    body: { appealId: ap.appeal.id, decision: 'REVERSED', note: 'Verified authorized revision 1' },
  });
  assert.equal(revSt, 200);
  assert.equal(rev.restoreAction.action, 'RESTORE');
  assert.equal(rev.restoreAction.target_revision, 1);
  await runAdminSql(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM mf_opportunities.public_search_opportunities WHERE id='${oppId}') THEN RAISE EXCEPTION 'RESTORED_OPP_MISSING_FROM_SEARCH'; END IF; END $$;`);

  // MF-149 / MF-174: Leak incident routes attribution for human review (NO automatic ban!)
  const [incSt, inc] = await postgresGovernance(authPool, {
    route: 'incidents/leak', method: 'POST', token: mod1.token, headers: privHeaders,
    body: { severity: 'HIGH', dataCategory: 'VAULT_PREVIEW', watermarkAlias: 'MF-TEST1234-ABCDEF', projectId, summary: 'Simulated leaked derivative screenshot.' },
  });
  assert.equal(incSt, 201);
  assert.equal(inc.incident.attribution_status, 'PENDING_HUMAN_REVIEW');

  // MF-178: High-watermark pauses optional media/invites while preserving safety/withdrawals/recovery
  const [budSt, bud] = await postgresGovernance(authPool, {
    route: 'budget', method: 'POST', token: mod1.token, headers: privHeaders,
    body: { invitations: 100, sessions: 10, storageBytes: 1000, backlog: 2, remainingBudgetInr: 40000 },
  });
  assert.equal(budSt, 200);
  assert.equal(bud.budget.high_watermark_paused, true);
  assert.deepEqual(bud.pausedOperations, ['OPTIONAL_MEDIA', 'NEW_INVITATIONS']);

  // MF-182: Beta gate default CLOSED -> 1 approval still CLOSED -> 2 approvals OPEN -> changed SHA CLOSED -> revoke 1 CLOSED!
  const sha1 = 'd4aa0d3';
  assert.equal((await postgresGovernance(authPool, { route: 'release/check', method: 'GET', params: new URLSearchParams({ buildSha: sha1 }) }))[0], 403);
  assert.equal((await postgresGovernance(authPool, { route: 'release/gate', method: 'POST', token: mod1.token, headers: privHeaders, body: { buildSha: sha1, enrollmentEnabled: true } }))[0], 200);
  assert.equal((await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: mod1.token, headers: privHeaders, body: { buildSha: sha1, roleLabel: 'Security' } }))[0], 200);
  assert.equal((await postgresGovernance(authPool, { route: 'release/check', method: 'GET', params: new URLSearchParams({ buildSha: sha1 }) }))[0], 403);
  assert.equal((await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: mod2.token, headers: privHeaders, body: { buildSha: sha1, roleLabel: 'Release Lead' } }))[0], 200);
  assert.equal((await postgresGovernance(authPool, { route: 'release/check', method: 'GET', params: new URLSearchParams({ buildSha: sha1 }) }))[0], 200);
  assert.equal((await postgresGovernance(authPool, { route: 'release/check', method: 'GET', params: new URLSearchParams({ buildSha: 'changed99' }) }))[0], 403);
  assert.equal((await postgresGovernance(authPool, { route: 'release/revoke', method: 'POST', token: mod1.token, headers: privHeaders, body: { buildSha: sha1, reviewerId: mod2.accountId } }))[0], 200);
  assert.equal((await postgresGovernance(authPool, { route: 'release/check', method: 'GET', params: new URLSearchParams({ buildSha: sha1 }) }))[0], 403);
});
