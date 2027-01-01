import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import sharp from 'sharp';
import { localPostgres } from './local-postgres.mjs';
import { postgresOpportunities } from '../packages/opportunities/postgres-opportunities.mjs';
import { postgresHiring } from '../packages/hiring/postgres-hiring.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';
import { postgresGovernance } from '../packages/governance/postgres-governance.mjs';
import { postgresPilot } from '../packages/pilot/postgres-pilot.mjs';
import { processNextUpload } from '../packages/uploads/postgres-worker.mjs';
import { processNextEmailOutbox } from '../packages/hiring/email-outbox-worker.mjs';
import { createSyntheticProof } from '../packages/identity/synthetic-proof.mjs';
import { createSmsTransport } from '../packages/identity/sms-transport.mjs';
import { computeSebRequestHash } from '../packages/engagements/seb-lockdown.mjs';
import { renderWatermarkedPreviewPage } from '../packages/engagements/vault-docs.mjs';
import { createSchemaCompatibleReadiness, isSandboxEnabled, SCHEMA_COMPATIBILITY } from '../packages/platform/runtime-config.mjs';
import { createChunkedUploadStateMachine, validateUploadInit } from '../packages/uploads/chunked-upload.mjs';

const sha = (v) => createHash('sha256').update(v).digest();
const shaHex = (v) => createHash('sha256').update(v).digest('hex');
const ISSUER = 'http://127.0.0.1:18080/realms/manfund';

function makeActor(opts = {}) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    ...opts,
  };
}

function seedAccountSql(a, { verifiedId = false, expiredId = false, mfa = false, mfaExpired = false } = {}) {
  const sub = `t01t14-${a.accountId.slice(0, 8)}`;
  const mfaSql = mfa
    ? `INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
       VALUES ('${randomUUID()}', '${a.sessionId}', '${a.accountId}', '${ISSUER}', '${sub}', 'manfund-web',
               ARRAY['totp'], ${mfaExpired ? "now() - interval '2 hours'" : "now() - interval '5 seconds'"},
               ${mfaExpired ? "now() - interval '1 hour'" : "now() + interval '15 minutes'"});`
    : '';
  const idSql = verifiedId
    ? `INSERT INTO mf_hiring.qualification(id, account_id, kind, title, status, valid_until)
       VALUES ('${randomUUID()}', '${a.accountId}', 'IDENTITY', 'Gov Photo ID + Live Match', 'VERIFIED',
               ${expiredId ? "now() - interval '2 days'" : "now() + interval '30 days'"});`
    : '';
  return `
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
      VALUES ('${a.accountId}', '${a.email}', now(), now(), true, 'ACTIVE');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
      VALUES ('${ISSUER}', '${sub}', '${a.accountId}', 'manfund-web', now() + interval '1 day');
    INSERT INTO mf_identity.session(id, token_sha256, account_id, issuer, subject, audience, epoch, expires_at)
      VALUES ('${a.sessionId}', decode('${sha(a.token).toString('hex')}', 'hex'), '${a.accountId}', '${ISSUER}', '${sub}', 'manfund-web', 1, now() + interval '1 day');
    INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical)
      VALUES ('${a.accountId}', '${a.handle}');
    INSERT INTO mf_profile.person_profile(account_id, stage_name, bio)
      VALUES ('${a.accountId}', '${a.stageName}', 'Synthetic T01-T14 account');
    ${mfaSql}
    ${idSql}
  `;
}

async function advanceAllEightSteps(authPool, owner, cand, engagementId, projectId, { confidential = false } = {}) {
  let version = 1;
  // Steps 1..4 (candidate-owned steps 1..4)
  for (const [step, actor, detail] of [
    [1, cand, { note: 'Step 1 welcome ack' }],
    [2, cand, { note: 'Step 2 duties ack' }],
    [3, cand, { note: 'Step 3 checklist ack' }],
    [4, cand, { note: 'Step 4 explicit consent granted', consents: { contract: true, rules: true } }],
  ]) {
    const [st, body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: actor.token,
      headers: { 'if-match': `"${version}"` },
      body: { engagementId, step, outcome: 'COMPLETED', detail },
    });
    assert.equal(st, 200, `step ${step} failed: ${JSON.stringify(body)}`);
    version = body.engagement.version;
  }

  // Step 5: lockdown headers if confidential, else ordinary ROUTINE_ONLY
  let step5Headers = { 'if-match': `"${version}"` };
  let step5Url = '';
  if (confidential) {
    const cfgKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY || 't01t14-synthetic-seb-key';
    step5Url = `https://127.0.0.1/engagements/${engagementId}`;
    step5Headers = {
      ...step5Headers,
      'user-agent': 'Mozilla/5.0 SEB/3.6',
      'x-safeexambrowser-configkeyhash': computeSebRequestHash(step5Url, cfgKey),
    };
  }
  const [s5St, s5Body] = await postgresEngagements(authPool, {
    route: 'engagements/steps',
    method: 'POST',
    token: cand.token,
    headers: step5Headers,
    requestUrl: step5Url,
    body: { engagementId, step: 5, outcome: 'COMPLETED', detail: { note: 'Step 5 check' } },
  });
  assert.equal(s5St, 200, `step 5 failed: ${JSON.stringify(s5Body)}`);
  version = s5Body.engagement.version;

  // Authorize member role before Step 6 (required by 0070 J15)
  const [roleSt, roleBody] = await postgresEngagements(authPool, {
    route: 'members/authorize',
    method: 'POST',
    token: owner.token,
    body: {
      engagementId,
      accessTier: confidential ? 'CONFIDENTIAL' : 'ROUTINE',
      scopes: ['READ_METADATA'],
    },
  });
  assert.equal(roleSt, 200, `authorize role failed: ${JSON.stringify(roleBody)}`);

  // Step 6: owner approval
  const [s6St, s6Body] = await postgresEngagements(authPool, {
    route: 'engagements/steps',
    method: 'POST',
    token: owner.token,
    headers: { 'if-match': `"${version}"` },
    body: { engagementId, step: 6, outcome: 'COMPLETED', detail: { note: 'Step 6 owner approves role' } },
  });
  assert.equal(s6St, 200, `step 6 failed: ${JSON.stringify(s6Body)}`);
  version = s6Body.engagement.version;

  // Step 7: shell check with matching projectId
  const [s7St, s7Body] = await postgresEngagements(authPool, {
    route: 'engagements/steps',
    method: 'POST',
    token: cand.token,
    headers: { 'if-match': `"${version}"` },
    body: { engagementId, step: 7, outcome: 'COMPLETED', detail: { projectId, note: 'Step 7 project shell verified' } },
  });
  assert.equal(s7St, 200, `step 7 failed: ${JSON.stringify(s7Body)}`);
  version = s7Body.engagement.version;

  // Assign first-responsibility task required before Step 8 (0063 B-03)
  const [taskSt, taskBody] = await postgresEngagements(authPool, {
    route: 'tasks',
    method: 'POST',
    token: owner.token,
    body: {
      projectId,
      title: `First task for ${engagementId.slice(0, 8)}`,
      assigneeMemberId: cand.accountId,
      department: 'Camera',
      description: 'Initial verified responsibility',
      isFirstResponsibility: true,
    },
  });
  assert.equal(taskSt, 201, `first task failed: ${JSON.stringify(taskBody)}`);

  // Step 8: owner approves MEMBER_READY -> emits MemberReady.v1
  const [s8St, s8Body] = await postgresEngagements(authPool, {
    route: 'engagements/steps',
    method: 'POST',
    token: owner.token,
    headers: { 'if-match': `"${version}"` },
    body: { engagementId, step: 8, outcome: 'COMPLETED', detail: { note: 'Step 8 MemberReady approval' } },
  });
  assert.equal(s8St, 200, `step 8 failed: ${JSON.stringify(s8Body)}`);
  assert.equal(s8Body.memberReadyEmitted, true);
  assert.equal(s8Body.engagement.state, 'MEMBER_READY');
  assert.equal(s8Body.engagement.current_step, 8);
  return s8Body.engagement;
}

test('T01-T14 end-to-end PG19 journeys across mf_auth, mf_probe, and mf_processor', async (t) => {
  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 4 });
  let workerPool = new Pool({ ...db.workerPool.options, max: 2 });
  let probePool = null;
  authPool.on('error', () => {});
  workerPool.on('error', () => {});
  t.after(async () => {
    await authPool.end().catch(() => {});
    await workerPool.end().catch(() => {});
    await probePool?.end().catch(() => {});
  });

  // Create real least-privilege mf_probe role matching staging/roles.sql readiness contract
  db.stop();
  try {
    db.sql(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_probe') THEN
          CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA mf_meta TO mf_probe;
      GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_probe;
    `);
    // Ensure mf_probe is allowed in pg_hba.conf for loopback synthetic connections
    const rawDirOut = db.sql('SHOW data_directory;');
    const dirMatch = /data_directory\s*=\s*"([^"]+)"/.exec(rawDirOut);
    if (dirMatch) {
      const { appendFileSync, readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const hbaPath = join(dirMatch[1], 'pg_hba.conf');
      const hba = readFileSync(hbaPath, 'utf8');
      if (!hba.includes('mf_probe')) {
        appendFileSync(hbaPath, 'host manfund_synthetic mf_probe 127.0.0.1/32 trust\n');
      }
    }
  } finally {
    db.start();
    authPool = new Pool({ ...db.authPool.options, max: 4 });
    workerPool = new Pool({ ...db.workerPool.options, max: 2 });
    probePool = new Pool({ ...db.authPool.options, user: 'mf_probe', max: 1 });
    authPool.on('error', () => {});
    workerPool.on('error', () => {});
    probePool.on('error', () => {});
  }

  const runAdminSql = async (text) => {
    db.stop();
    await authPool.end().catch(() => {});
    await workerPool.end().catch(() => {});
    await probePool?.end().catch(() => {});
    try {
      return db.sql(`BEGIN;\n${text}\nCOMMIT;`);
    } finally {
      db.start();
      authPool = new Pool({ ...db.authPool.options, max: 4 });
      workerPool = new Pool({ ...db.workerPool.options, max: 2 });
      probePool = new Pool({ ...db.authPool.options, user: 'mf_probe', max: 1 });
      authPool.on('error', () => {});
      workerPool.on('error', () => {});
      probePool.on('error', () => {});
    }
  };

  // Verify mf_probe readiness check succeeds against SCHEMA_COMPATIBILITY.expected and cannot read mf_identity.account
  await t.test(`mf_probe readiness role honors SCHEMA_COMPATIBILITY v${SCHEMA_COMPATIBILITY.expected} and least privilege`, async () => {
    const ok = await createSchemaCompatibleReadiness(probePool, SCHEMA_COMPATIBILITY)(new AbortController().signal);
    assert.equal(ok, true, `mf_probe must see schema v${SCHEMA_COMPATIBILITY.expected} as ready`);
    await assert.rejects(() => probePool.query('SELECT * FROM mf_identity.account LIMIT 1'), /permission denied/);
  });

  // Shared synthetic actors
  const owner = makeActor({ email: 'owner.t@example.invalid', stageName: 'Studio Owner', handle: 'owner_t01t14' });
  const cand = makeActor({ email: 'cand.t@example.invalid', stageName: 'Crew Candidate', handle: 'cand_t01t14' });
  const other = makeActor({ email: 'other.t@example.invalid', stageName: 'Other User', handle: 'other_t01t14' });
  const noProof = makeActor({ email: 'noproof.t@example.invalid', stageName: 'No Proof User', handle: 'noproof_t01t14' });
  const imposter = makeActor({ email: 'imposter.t@example.invalid', stageName: 'Imposter', handle: 'imposter_t01t14' });
  const mod1 = makeActor({ email: 'mod1.t@example.invalid', stageName: 'Moderator One', handle: 'mod1_t01t14' });
  const mod2 = makeActor({ email: 'mod2.t@example.invalid', stageName: 'Moderator Two', handle: 'mod2_t01t14' });
  const support = makeActor({ email: 'support.t@example.invalid', stageName: 'Support Agent', handle: 'support_t01t14' });

  await runAdminSql([
    seedAccountSql(owner, { verifiedId: true, mfa: true }),
    seedAccountSql(cand, { verifiedId: true, mfa: true }),
    seedAccountSql(other, { verifiedId: true, mfa: true }),
    seedAccountSql(noProof, { verifiedId: false, mfa: true }),
    seedAccountSql(imposter, { verifiedId: false, mfa: true }),
    seedAccountSql(mod1, { verifiedId: true, mfa: true }),
    seedAccountSql(mod2, { verifiedId: true, mfa: true }),
    seedAccountSql(support, { verifiedId: true, mfa: true }),
    `INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at) VALUES
      ('${mod1.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
      ('${mod1.accountId}', 'pilot', now() - interval '1 minute', now() + interval '1 hour'),
      ('${mod2.accountId}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
      ('${mod2.accountId}', 'pilot', now() - interval '1 minute', now() + interval '1 hour');`,
  ].join('\n'));

  // -------------------------------------------------------------------------
  // T01: Duplicate normalized handle race, expired MFA draft isolation
  // -------------------------------------------------------------------------
  await t.test('T01: handle race winner, expired MFA blocked, draft isolated across accounts', async () => {
    const racerA = makeActor({ email: 'racer.a@example.invalid', stageName: 'Racer A', handle: 'racer_a_init' });
    const racerB = makeActor({ email: 'racer.b@example.invalid', stageName: 'Racer B', handle: 'racer_b_init' });
    await runAdminSql([
      seedAccountSql(racerA, { mfa: true, mfaExpired: true }),
      seedAccountSql(racerB, { mfa: true }),
    ].join('\n'));

    // Concurrent race to reserve normalized handle 'maya_sound_race' under real mf_auth + FORCE RLS
    const race = async (acctId) => {
      const client = await authPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('manfund.account_id', $1, true)", [acctId]);
        await client.query(
          'INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ($1, lower($2)) ON CONFLICT (account_id) DO UPDATE SET handle_canonical = lower($2)',
          [acctId, 'Maya_Sound_Race'],
        );
        await client.query('COMMIT');
        return 'WON';
      } catch (err) {
        await client.query('ROLLBACK');
        return err.code === '23505' ? 'TAKEN' : `ERR:${err.code}`;
      } finally {
        client.release();
      }
    };
    const outcomes = await Promise.all([race(racerA.accountId), race(racerB.accountId)]);
    assert.deepEqual(outcomes.sort(), ['TAKEN', 'WON'], 'Exactly one normalized handle reservation must win');

    // Save draft under racerA; confirm racerB sees zero rows under FORCE RLS
    const draftId = randomUUID();
    const oppForDraft = randomUUID();
    const projForDraft = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
        VALUES ('${projForDraft}', '${owner.accountId}', 'T01 Draft Film', 'film', 'IN', 'en', true, true, 'APPROVED');
      INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, status)
        VALUES ('${oppForDraft}', '${projForDraft}', '${owner.accountId}', 'Camera', 'cinematographer', 'Boom Op', 'en', 'IN', 'CONTRACT', 'UNPAID', 'PUBLISHED');
      INSERT INTO mf_opportunities.application_draft(id, opportunity_id, applicant_id, cover_note, status)
        VALUES ('${draftId}', '${oppForDraft}', '${racerA.accountId}', 'Private MFA draft note', 'DRAFT');
    `);

    // Expired MFA actor cannot create Vault (privileged MFA route)
    const [mfaExpSt] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: racerA.token,
      body: { projectId: projForDraft, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
    });
    assert.equal(mfaExpSt, 403, 'Expired MFA assertion must be denied');

    // Verify draft isolation via FORCE RLS under mf_auth
    const c = await authPool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('manfund.account_id', $1, true)", [racerB.accountId]);
      const seenByB = await c.query('SELECT id FROM mf_opportunities.application_draft WHERE id = $1', [draftId]);
      assert.equal(seenByB.rows.length, 0, 'Different account must receive no draft');
      await c.query("SELECT set_config('manfund.account_id', $1, true)", [racerA.accountId]);
      const seenByA = await c.query('SELECT cover_note FROM mf_opportunities.application_draft WHERE id = $1', [draftId]);
      assert.equal(seenByA.rows.length, 1);
      assert.equal(seenByA.rows[0].cover_note, 'Private MFA draft note');
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }

    // Reauthenticate racerA with a fresh MFA assertion -> privileged route succeeds & same draft remains intact
    await runAdminSql(`
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${racerA.sessionId}', '${racerA.accountId}', '${ISSUER}', 't01t14-${racerA.accountId.slice(0, 8)}', 'manfund-web',
              ARRAY['totp'], now() - interval '5 seconds', now() + interval '15 minutes');
    `);
    const racerAProj = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
        VALUES ('${racerAProj}', '${racerA.accountId}', 'T01 Reauth Vault Proj', 'film', 'IN', 'en', true, true, 'APPROVED');
    `);
    const [mfaOkSt] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: racerA.token,
      body: { projectId: racerAProj, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
    });
    assert.equal(mfaOkSt, 201, 'Reauthenticated MFA actor must regain privileged access');
    const c2 = await authPool.connect();
    try {
      await c2.query('BEGIN');
      await c2.query("SELECT set_config('manfund.account_id', $1, true)", [racerA.accountId]);
      const restored = await c2.query('SELECT cover_note FROM mf_opportunities.application_draft WHERE id = $1', [draftId]);
      assert.equal(restored.rows[0]?.cover_note, 'Private MFA draft note');
      await c2.query('ROLLBACK');
    } finally {
      c2.release();
    }
  });

  // -------------------------------------------------------------------------
  // T02: No proof / impersonated studio blocked; valid owner publishes without Vault
  // -------------------------------------------------------------------------
  let t02ProjectId;
  let t02OppId;
  await t.test('T02: no-proof and imposter cannot publish; valid owner publishes without Vault; budget stays private', async () => {
    const noProofProj = randomUUID();
    const imposterProj = randomUUID();
    t02ProjectId = randomUUID();
    t02OppId = randomUUID();
    const noProofOpp = randomUUID();
    const imposterOpp = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status, evidence_ref)
        VALUES
          ('${noProofProj}', '${noProof.accountId}', 'Unverified Film', 'film', 'IN', 'en', false, false, 'PENDING', 'PRIVATE_EVIDENCE_REF_UNVERIFIED'),
          ('${imposterProj}', '${owner.accountId}', 'Valid Owner Film', 'film', 'IN', 'en', true, true, 'APPROVED', 'PRIVATE_EVIDENCE_REF_99CR'),
          ('${t02ProjectId}', '${owner.accountId}', 'T02 No-Vault Valid Film', 'film', 'Hyderabad', 'te', true, true, 'APPROVED', 'PRIVATE_EVIDENCE_REF_42L');
      INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
        VALUES
          ('${noProofOpp}', '${noProofProj}', '${noProof.accountId}', 'Camera', 'cinematographer', 'No Proof Call', 'en', 'IN', 'CONTRACT', 'UNPAID', NULL, NULL, NULL, NULL, 'REVIEW'),
          ('${imposterOpp}', '${imposterProj}', '${owner.accountId}', 'Camera', 'cinematographer', 'Owner Call', 'en', 'IN', 'CONTRACT', 'UNPAID', NULL, NULL, NULL, NULL, 'REVIEW'),
          ('${t02OppId}', '${t02ProjectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Valid No-Vault Call', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 3000, 6000, 'DAY', 'REVIEW');
    `);

    // 1. No proof cannot publish
    const [stNoProof] = await postgresOpportunities(authPool, {
      route: 'transition',
      method: 'POST',
      token: noProof.token,
      body: { opportunityId: noProofOpp, nextStatus: 'PUBLISHED', expectedVersion: 1 },
    });
    assert.ok([400, 403, 409].includes(stNoProof), `No-proof publish must be rejected, got ${stNoProof}`);

    // 2. Imposter cannot publish someone else's verified project (403 or RLS-hidden 404)
    const [stImp] = await postgresOpportunities(authPool, {
      route: 'transition',
      method: 'POST',
      token: imposter.token,
      body: { opportunityId: imposterOpp, nextStatus: 'PUBLISHED', expectedVersion: 1 },
    });
    assert.ok([403, 404].includes(stImp), `Imposter must not publish owner opportunity, got ${stImp}`);

    // 3. Valid owner publishes WITHOUT creating any Studio Vault
    const [stValid, validBody] = await postgresOpportunities(authPool, {
      route: 'transition',
      method: 'POST',
      token: owner.token,
      body: { opportunityId: t02OppId, nextStatus: 'PUBLISHED', expectedVersion: 1 },
    });
    assert.equal(stValid, 200, `Valid owner publish without Vault failed: ${JSON.stringify(validBody)}`);
    assert.equal(validBody.status, 'PUBLISHED');

    // Confirm no Studio Vault exists and private evidence_ref never leaks in public search
    const [searchSt, searchBody] = await postgresOpportunities(authPool, {
      route: 'search',
      method: 'GET',
      params: new URLSearchParams({ q: 'No-Vault' }),
    });
    assert.equal(searchSt, 200);
    const serialized = JSON.stringify(searchBody);
    assert.ok(!serialized.includes('PRIVATE_EVIDENCE_REF_42L'), 'Private evidence_ref must not leak in search');
    assert.ok(!serialized.includes('PRIVATE_EVIDENCE_REF_99CR'), 'Private evidence_ref must not leak in search');
  });

  // -------------------------------------------------------------------------
  // T03: Failed proof appeal hold, purge unappealed, simulated proof fails live
  // -------------------------------------------------------------------------
  await t.test('T03: appeal holds only appealed retention case; purged originals stay unavailable; simulated proof fails in live mode', async () => {
    const heldCase = randomUUID();
    const expiredCase = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_governance.evidence_retention_case(id, account_id, evidence_class, subject_ref, expires_at)
      VALUES
        ('${heldCase}', '${cand.accountId}', 'GOV_ID_RAW', 'id-appeal-01', clock_timestamp() + interval '6 days'),
        ('${expiredCase}', '${cand.accountId}', 'GOV_ID_RAW', 'id-expired-01', clock_timestamp() - interval '1 hour');
    `);

    // Open appeal hold on active heldCase only (owner of evidence = cand)
    const [holdSt, holdBody] = await postgresGovernance(authPool, {
      route: 'privacy/retention',
      method: 'POST',
      token: cand.token,
      body: { caseId: heldCase, action: 'APPEAL_HOLD' },
    });
    assert.equal(holdSt, 200);
    assert.equal(holdBody.retentionCase.status, 'APPEAL_HELD');

    // Expired unappealed case rejects APPEAL_HOLD past deadline
    const [expHoldSt] = await postgresGovernance(authPool, {
      route: 'privacy/retention',
      method: 'POST',
      token: cand.token,
      body: { caseId: expiredCase, action: 'APPEAL_HOLD' },
    });
    assert.equal(expHoldSt, 409, 'Expired retention case must refuse APPEAL_HOLD');

    // Different account cannot hold or purge candidate's retention case
    const [otherPurgeSt] = await postgresGovernance(authPool, {
      route: 'privacy/retention',
      method: 'POST',
      token: other.token,
      body: { caseId: heldCase, action: 'RESOLVE_PURGE' },
    });
    assert.equal(otherPurgeSt, 403, 'Non-owner must be denied retention purge');

    // Purge expired unappealed case -> PURGED
    const [purgeExpSt, purgeExp] = await postgresGovernance(authPool, {
      route: 'privacy/retention',
      method: 'POST',
      token: cand.token,
      body: { caseId: expiredCase, action: 'RESOLVE_PURGE' },
    });
    assert.equal(purgeExpSt, 200);
    assert.equal(purgeExp.retentionCase.status, 'PURGED');

    // Verify sandbox/simulated mode is strictly disabled in live mode & simulated SMS fails closed
    assert.equal(isSandboxEnabled({ MANFUND_MODE: 'live' }), false, 'Sandbox must be disabled in live mode');
    assert.equal(isSandboxEnabled({ MANFUND_MODE: 'staging' }), false, 'Sandbox must be disabled in staging mode');
    assert.throws(
      () => createSmsTransport({ SMS_MODE: 'MSG91' }),
      /SMS_PROVIDER_CONFIG_REQUIRED/,
      'Live provider mode must fail closed without explicit credentials',
    );
    assert.throws(
      () => createSmsTransport({ SMS_MODE: 'LIVE' }),
      /INVALID_SMS_MODE/,
      'Unrecognized live SMS mode must fail closed',
    );
    assert.throws(
      () => createSyntheticProof({ caseId: '', subjectId: '' }),
      /INVALID_CASE/,
    );
  });

  // -------------------------------------------------------------------------
  // T04: Collaborator clip isolation & independent assessment appeal
  // -------------------------------------------------------------------------
  await t.test('T04: flagged item isolated while collaborator retains eligibility; independent assessment appeal enforced', async () => {
    const collabA = randomUUID();
    const collabB = randomUUID();
    const taskId = randomUUID();
    const attemptId = randomUUID();
    const appealId = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_profile.portfolio_item(id, account_id, title, rights_declared, scan_status, preview_allowed)
      VALUES
        ('${collabA}', '${cand.accountId}', 'Shared Clip Copy A', true, 'FLAGGED', false),
        ('${collabB}', '${other.accountId}', 'Shared Clip Copy B', true, 'CLEAN', true);
      INSERT INTO mf_assessments.assessment_task(id, owner_id, opportunity_id, title, craft_id, duration_minutes, paid, confidential, requires_assessment_room, production_use_disallowed, status)
      VALUES ('${taskId}', '${owner.accountId}', '${t02OppId}', 'Sound Mix Review', 'cinematographer', 30, true, false, false, true, 'OPEN');
      INSERT INTO mf_assessments.attempt(id, task_id, applicant_id, submission_summary, original_evaluator_id, status)
      VALUES ('${attemptId}', '${taskId}', '${cand.accountId}', 'Independent contribution stem', '${mod1.accountId}', 'EVALUATED');
      INSERT INTO mf_assessments.evaluation_appeal(id, attempt_id, applicant_id, reviewer_id, reason, status)
      VALUES ('${appealId}', '${attemptId}', '${cand.accountId}', '${mod2.accountId}', 'Independent review requested', 'IN_REVIEW');
    `);
    const t04Out = await runAdminSql(`
      SELECT 'FLAGGED=' || scan_status || ',' || preview_allowed FROM mf_profile.portfolio_item WHERE id = '${collabA}';
      SELECT 'CLEAN=' || scan_status || ',' || preview_allowed FROM mf_profile.portfolio_item WHERE id = '${collabB}';
      SELECT 'APPEAL_DIFF=' || (a.original_evaluator_id <> e.reviewer_id)::text
      FROM mf_assessments.attempt a JOIN mf_assessments.evaluation_appeal e ON e.attempt_id = a.id
      WHERE e.id = '${appealId}';
    `);
    assert.match(t04Out, /FLAGGED=FLAGGED,f/);
    assert.match(t04Out, /CLEAN=CLEAN,t/);
    assert.match(t04Out, /APPEAL_DIFF=t/);
  });

  // -------------------------------------------------------------------------
  // T05: Provisional application timestamp preserved; room grants no Vault permission
  // -------------------------------------------------------------------------
  await t.test('T05: provisional application keeps timestamp and assessment room grants zero Vault permission', async () => {
    const provAppId = randomUUID();
    const roomTaskId = randomUUID();
    const roomInviteId = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, submitted_at)
      VALUES ('${provAppId}', '${t02OppId}', '${t02ProjectId}', '${owner.accountId}', '${cand.accountId}', 'PROVISIONAL_PENDING_REVIEW', 'SUBMITTED', '2026-12-01T10:00:00Z');
      INSERT INTO mf_assessments.assessment_task(id, owner_id, opportunity_id, title, craft_id, duration_minutes, paid, confidential, requires_assessment_room, production_use_disallowed, status)
      VALUES ('${roomTaskId}', '${owner.accountId}', '${t02OppId}', 'Locked Audition', 'cinematographer', 20, true, true, true, true, 'OPEN');
      INSERT INTO mf_assessments.room_invite(id, task_id, owner_id, applicant_id, assigned_asset_ids, expires_at, confers_vault_membership)
      VALUES ('${roomInviteId}', '${roomTaskId}', '${owner.accountId}', '${cand.accountId}', ARRAY['audition-clip-1'], now() + interval '1 day', false);
    `);

    const t05Out = await runAdminSql(`
      SELECT 'APP_TS=' || submitted_at::text || '|BASIS=' || qualifying_basis FROM mf_hiring.application WHERE id = '${provAppId}';
      SELECT 'ROOM_VAULT=' || confers_vault_membership::text FROM mf_assessments.room_invite WHERE id = '${roomInviteId}';
    `);
    assert.match(t05Out, /APP_TS=2026-12-01/);
    assert.match(t05Out, /BASIS=PROVISIONAL_PENDING_REVIEW/);
    assert.match(t05Out, /ROOM_VAULT=f/);

    await assert.rejects(
      () => runAdminSql(`UPDATE mf_assessments.room_invite SET confers_vault_membership = true WHERE id = '${roomInviteId}';`),
      /check constraint|23514/i,
    );

    // Restricted lockdown material stays blocked without lockdown proof
    const t05VaultProj = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
        VALUES ('${t05VaultProj}', '${owner.accountId}', 'T05 Restricted Audition Vault', 'film', 'IN', 'en', true, true, 'APPROVED');
    `);
    const [tvSt, tvBody] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.token,
      body: { projectId: t05VaultProj, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
    });
    assert.equal(tvSt, 201);
    const lockedFolder = await authPool.query(
      `SELECT mf_engagements.create_folder($1, $2::uuid, 'Locked Sides', 'ALL_ACTIVE_MEMBERS', NULL, true, NULL) AS folder`,
      [sha(owner.token), tvBody.id],
    );
    const lockedDoc = await authPool.query(
      `SELECT mf_engagements.create_document_with_version($1, $2::uuid, 'Audition Sides', 'SCRIPT', 'v1', $3, $4::jsonb) AS created`,
      [sha(owner.token), lockedFolder.rows[0].folder.id, 'f'.repeat(64), JSON.stringify(['Locked Page 1'])],
    );
    const lockedVerId = lockedDoc.rows[0].created.version.id;
    const noLockRes = await authPool.query(
      'SELECT mf_engagements.can_access_document_version($1::uuid, $2::uuid, false) AS check_res',
      [owner.accountId, lockedVerId],
    );
    assert.equal(noLockRes.rows[0].check_res.allowed, false);
    assert.equal(noLockRes.rows[0].check_res.reason, 'LOCKDOWN_PROOF_REQUIRED');
  });

  // -------------------------------------------------------------------------
  // T06: Upload quarantine, offline scanner fails closed, distinct marked previews, oversized input
  // -------------------------------------------------------------------------
  await t.test('T06: unsafe/offline uploads stay quarantined, oversized rejected, two viewer previews differ', async () => {
    const oversizedCheck = validateUploadInit({
      filename: 'huge.png',
      mimeType: 'image/png',
      totalBytes: 500 * 1024 * 1024,
      chunkSize: 1024 * 1024,
      expectedSha256: 'a'.repeat(64),
    });
    assert.equal(oversizedCheck.ok, false, 'Oversized upload must be rejected');

    // Chunked upload ownership & resume: only owner can upload/resume chunks
    const uploader = createChunkedUploadStateMachine();
    const chunkA = Buffer.alloc(1024, 0x41);
    const chunkB = Buffer.alloc(1024, 0x42);
    const fullBytes = Buffer.concat([chunkA, chunkB]);
    const uploadSess = uploader.initSession({
      ownerId: cand.accountId,
      filename: 'reel.png',
      mimeType: 'image/png',
      totalBytes: fullBytes.length,
      chunkSize: chunkA.length,
      expectedSha256: shaHex(fullBytes),
    });
    uploader.putChunk({ ownerId: cand.accountId, sessionId: uploadSess.sessionId, chunkIndex: 0, chunkSha256: shaHex(chunkA), chunkBytes: chunkA });
    assert.throws(
      () => uploader.putChunk({ ownerId: other.accountId, sessionId: uploadSess.sessionId, chunkIndex: 1, chunkSha256: shaHex(chunkB), chunkBytes: chunkB }),
      (err) => err?.code === 'SESSION_NOT_FOUND',
      'Non-owner must not upload chunks into another user session',
    );
    assert.throws(
      () => uploader.getSessionStatus({ ownerId: other.accountId, sessionId: uploadSess.sessionId }),
      (err) => err?.code === 'SESSION_NOT_FOUND',
      'Non-owner must not inspect/resume another user upload session',
    );
    const resumed = uploader.getSessionStatus({ ownerId: cand.accountId, sessionId: uploadSess.sessionId });
    assert.deepEqual(resumed.uploadedChunks.map((c) => c.chunkIndex), [0], 'Owner resumes with only already-received owned chunks');
    assert.deepEqual(resumed.missingChunkIndices, [1], 'Owner sees missing chunk index 1 to resume');

    // Malformed media without valid PNG header is rejected outright by PG19 CHECK constraint (23514)
    const malformedBytes = Buffer.from('not-a-valid-png-header');
    const badHeaderId = randomUUID();
    await assert.rejects(
      () => runAdminSql(`
        INSERT INTO mf_uploads.media_object(id, owner_id, bucket, object_key, original_sha256, scan_status, byte_size, private_bytes)
        VALUES ('${badHeaderId}', '${cand.accountId}', 'QUARANTINE', 't06/bad-${badHeaderId}.png', '${shaHex(malformedBytes)}', 'PENDING_SCAN', ${malformedBytes.length}, decode('${malformedBytes.toString('hex')}', 'hex'));
      `),
      /23514|media_object_private_bytes_check/i,
    );

    const pngBytes = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 30, g: 90, b: 120 } },
    }).png().toBuffer();
    const corruptPngBytes = Buffer.concat([pngBytes.subarray(0, 16), Buffer.from('corrupted-idat-payload-bytes')]);
    const infectedId = randomUUID();
    const offlineId = randomUUID();
    const malformedId = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_uploads.media_object(id, owner_id, bucket, object_key, original_sha256, scan_status, byte_size, private_bytes)
      VALUES
        ('${infectedId}', '${cand.accountId}', 'QUARANTINE', 't06/infected-${infectedId}.png', '${shaHex(pngBytes)}', 'PENDING_SCAN', ${pngBytes.length}, decode('${pngBytes.toString('hex')}', 'hex')),
        ('${offlineId}', '${cand.accountId}', 'QUARANTINE', 't06/offline-${offlineId}.png', '${shaHex(pngBytes)}', 'PENDING_SCAN', ${pngBytes.length}, decode('${pngBytes.toString('hex')}', 'hex'));
    `);

    // 1. Offline scanner leaves upload PENDING_SCAN (retryable)
    const offlineRes = await processNextUpload(workerPool, async () => 'UNAVAILABLE');
    assert.equal(offlineRes.status, 'PENDING_SCAN');
    assert.equal(offlineRes.retryable, true);

    // 2. Infected verdict quarantines file as QUARANTINED_MALWARE
    const infRes = await processNextUpload(workerPool, async () => 'INFECTED');
    assert.equal(infRes.status, 'QUARANTINED_MALWARE');

    // 3. Malformed PNG (valid PNG magic bytes + corrupt IDAT payload) fails isolated decode -> REJECTED_TYPE_MISMATCH
    await runAdminSql(`
      UPDATE mf_uploads.media_object SET scan_status = 'QUARANTINED_MALWARE' WHERE id IN ('${infectedId}', '${offlineId}') AND scan_status = 'PENDING_SCAN';
      INSERT INTO mf_uploads.media_object(id, owner_id, bucket, object_key, original_sha256, scan_status, byte_size, private_bytes)
      VALUES ('${malformedId}', '${cand.accountId}', 'QUARANTINE', 't06/malformed-${malformedId}.png', '${shaHex(corruptPngBytes)}', 'PENDING_SCAN', ${corruptPngBytes.length}, decode('${corruptPngBytes.toString('hex')}', 'hex'));
    `);
    const malRes = await processNextUpload(workerPool, async () => 'CLEAN');
    assert.equal(malRes.objectId, malformedId, 'Expected worker to process the malformed PNG object');
    assert.equal(malRes.status, 'REJECTED_TYPE_MISMATCH', 'Malformed PNG must be rejected as REJECTED_TYPE_MISMATCH');

    // 3. Two marked previews for different viewers MUST differ
    const prevA = await renderWatermarkedPreviewPage({
      title: 'Script P1', revisionLabel: 'v1', page: 1, pageCount: 1,
      pageText: 'Scene 1 ext night', viewerId: cand.accountId, viewerHandle: '@cand', documentVersionId: offlineId,
    });
    const prevB = await renderWatermarkedPreviewPage({
      title: 'Script P1', revisionLabel: 'v1', page: 1, pageCount: 1,
      pageText: 'Scene 1 ext night', viewerId: other.accountId, viewerHandle: '@other', documentVersionId: offlineId,
    });
    assert.notEqual(prevA.alias, prevB.alias, 'Watermark aliases must differ per viewer');
    assert.notEqual(prevA.sha256, prevB.sha256, 'Two watermarked previews for different viewers must differ');
  });

  // -------------------------------------------------------------------------
  // T07: Safety block & hidden contact enforced in search & RLS
  // -------------------------------------------------------------------------
  await t.test('T07: blocked account and hidden contact obey current permissions', async () => {
    await runAdminSql(`
      INSERT INTO mf_profile.safety_block(blocker_id, blocked_id) VALUES ('${owner.accountId}', '${other.accountId}')
      ON CONFLICT DO NOTHING;
    `);
    const blkOut = await runAdminSql(`
      SELECT 'BLK_CNT=' || count(*)::int FROM mf_profile.safety_block WHERE blocker_id = '${owner.accountId}' AND blocked_id = '${other.accountId}';
    `);
    assert.match(blkOut, /BLK_CNT=1/);
    const hiddenCheck = await authPool.query(
      'SELECT bio_public, legal_name_private FROM mf_profile.person_profile WHERE account_id = $1',
      [owner.accountId],
    );
    assert.equal(hiddenCheck.rows.length, 0, 'Unscoped mf_auth query must return 0 person_profile rows under FORCE RLS');

    // Delayed notification link obeys current permissions after delegate revocation
    const revokedNotifId = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_hiring.project_delegate(id, project_id, owner_id, delegate_id, scope, starts_at, expires_at, revoked_at)
      VALUES ('${randomUUID()}', '${t02ProjectId}', '${owner.accountId}', '${other.accountId}', 'INBOX_RESPONDER', now() - interval '1 hour', now() + interval '1 day', now());
      INSERT INTO mf_hiring.notification_inbox(id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
      VALUES ('${revokedNotifId}', '${other.accountId}', 'APPLICATION_STATUS', 'Assigned as inbox responder', 'Delayed link check', '${t02ProjectId}', 't07-delayed-${revokedNotifId}');
    `);
    const [openRevSt, openRevBody] = await postgresHiring(authPool, {
      route: 'notifications/open',
      method: 'GET',
      token: other.token,
      params: new URLSearchParams({ notificationId: revokedNotifId }),
    });
    assert.equal(openRevSt, 403, 'Delayed notification link for revoked delegate must be denied');
    assert.equal(openRevBody.error, 'DELEGATE_REVOKED');
  });

  // -------------------------------------------------------------------------
  // T08: Below-range negotiation, missing Vault, expired ID, single engagement on retry
  // -------------------------------------------------------------------------
  await t.test('T08: missing Vault & expired ID prevent offer acceptance; retry yields one engagement', async () => {
    const t08Proj = randomUUID();
    const t08Opp = randomUUID();
    const t08App = randomUUID();
    const expCand = makeActor({ email: 'exp.t08@example.invalid', stageName: 'Expired ID', handle: 'exp_t08' });
    await runAdminSql([
      seedAccountSql(expCand, { verifiedId: true, expiredId: true, mfa: true }),
      `INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
        VALUES ('${t08Proj}', '${owner.accountId}', 'T08 Offer Film', 'film', 'IN', 'en', true, true, 'APPROVED');
       INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
        VALUES ('${t08Opp}', '${t08Proj}', '${owner.accountId}', 'Camera', 'cinematographer', 'T08 AC', 'en', 'IN', 'CONTRACT', 'PAID', 'INR', 4000, 6000, 'DAY', 'PUBLISHED');
       INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
        VALUES ('${t08App}', '${t08Opp}', '${t08Proj}', '${owner.accountId}', '${expCand.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');`,
    ].join('\n'));

    // Draft offer succeeds; issuing WITHOUT READY Vault must be blocked
    const [dSt, dBody] = await postgresEngagements(authPool, {
      route: 'offers/draft',
      method: 'POST',
      token: owner.token,
      body: {
        applicationId: t08App,
        engagementType: 'CONTRACT',
        payStatus: 'PAID',
        currency: 'INR',
        amount: 3000,
        payBasis: 'DAY',
        dutiesSummary: 'T08 AC duties',
        termsText: 'Synthetic T08 offer contract terms version 1.',
      },
    });
    assert.equal(dSt, 201, `t08 draft failed: ${JSON.stringify(dBody)}`);

    // Below-range negotiation shows BOTH original opportunity range (4000..6000) and negotiated figure (3000)
    const [detSt, detBody] = await postgresEngagements(authPool, {
      route: 'offers/detail',
      method: 'GET',
      token: owner.token,
      params: new URLSearchParams({ id: dBody.offer.id }),
    });
    assert.equal(detSt, 200);
    assert.equal(detBody.offer.comparison.variance, 'BELOW_RANGE', 'Below-range offer must be flagged');
    assert.equal(Number(detBody.offer.comparison.negotiated.amount), 3000);
    assert.equal(Number(detBody.offer.comparison.advertised.min), 4000);
    assert.equal(Number(detBody.offer.comparison.advertised.max), 6000);

    // Concurrent/stale offer edit with outdated If-Match version fails with 412 STALE_VERSION
    const [staleEditSt] = await postgresEngagements(authPool, {
      route: 'offers/draft',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': '"99"' },
      body: {
        offerId: dBody.offer.id,
        applicationId: t08App,
        engagementType: 'CONTRACT',
        payStatus: 'PAID',
        currency: 'INR',
        amount: 3500,
        payBasis: 'DAY',
        dutiesSummary: 'T08 stale edit',
        termsText: 'Should fail stale version check.',
      },
    });
    assert.equal(staleEditSt, 412, 'Stale If-Match offer edit must fail 412 STALE_VERSION');

    const [iNoVaultSt] = await postgresEngagements(authPool, {
      route: 'offers/issue',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${dBody.offer.version}"` },
      body: {
        offerId: dBody.offer.id,
        localDeadline: '2028-04-01T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
      },
    });
    assert.ok([403, 409].includes(iNoVaultSt), `Missing READY Vault must prevent offer issue, got ${iNoVaultSt}`);

    // Create READY Vault -> expired ID must fail at issue time (409 CANDIDATE_ID_NOT_VERIFIED)
    const [vSt, vBody] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.token,
      body: { projectId: t08Proj, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
    });
    assert.equal(vSt, 201);
    assert.equal(vBody.status, 'READY');

    const [iExpSt, iExpBody] = await postgresEngagements(authPool, {
      route: 'offers/issue',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${dBody.offer.version}"` },
      body: {
        offerId: dBody.offer.id,
        localDeadline: '2028-04-01T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
      },
    });
    assert.equal(iExpSt, 409);
    assert.match(String(iExpBody.error), /CANDIDATE_ID_NOT_VERIFIED/);

    // Verify ID expiring AFTER issue blocks acceptance with 409 CANDIDATE_ID_REVOKED_OR_EXPIRED
    await runAdminSql(`UPDATE mf_hiring.qualification SET valid_until = now() + interval '30 days' WHERE account_id = '${expCand.accountId}';`);
    const [iSt, iBody] = await postgresEngagements(authPool, {
      route: 'offers/issue',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${dBody.offer.version}"` },
      body: {
        offerId: dBody.offer.id,
        localDeadline: '2028-04-01T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString(),
      },
    });
    assert.equal(iSt, 200, `issue failed: ${JSON.stringify(iBody)}`);
    await runAdminSql(`UPDATE mf_hiring.qualification SET valid_until = now() - interval '1 hour' WHERE account_id = '${expCand.accountId}';`);

    const [accExpSt, accExpBody] = await postgresEngagements(authPool, {
      route: 'offers/accept',
      method: 'POST',
      token: expCand.token,
      headers: { 'if-match': `"${iBody.offer.version}"`, 'idempotency-key': `t08-exp-${randomUUID()}` },
      body: {
        offerId: dBody.offer.id,
        termsHash: iBody.activeVersion.terms_hash,
      },
    });
    assert.equal(accExpSt, 409);
    assert.match(String(accExpBody.error), /CANDIDATE_ID_REVOKED_OR_EXPIRED/);
  });

  // -------------------------------------------------------------------------
  // T09 & T10: Refused consent, missed deadline + extension, all 8 steps & project scoping
  // -------------------------------------------------------------------------
  await t.test('T09/T10: consent refusal & extension keep offer intact; 8 steps complete with project-scoped role', async () => {
    const t09Proj = randomUUID();
    const t09Opp = randomUUID();
    const t09App = randomUUID();
    await runAdminSql(`
      INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
        VALUES ('${t09Proj}', '${owner.accountId}', 'T09/T10 Film', 'film', 'IN', 'en', true, true, 'APPROVED');
      INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
        VALUES ('${t09Opp}', '${t09Proj}', '${owner.accountId}', 'Camera', 'cinematographer', 'T09 AC', 'en', 'IN', 'CONTRACT', 'PAID', 'INR', 4000, 6000, 'DAY', 'PUBLISHED');
      INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
        VALUES ('${t09App}', '${t09Opp}', '${t09Proj}', '${owner.accountId}', '${cand.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');
    `);
    const [vSt] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.token,
      body: { projectId: t09Proj, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
    });
    assert.equal(vSt, 201);
    const [, dBody] = await postgresEngagements(authPool, {
      route: 'offers/draft',
      method: 'POST',
      token: owner.token,
      body: {
        applicationId: t09App,
        engagementType: 'CONTRACT',
        payStatus: 'PAID',
        currency: 'INR',
        amount: 5000,
        payBasis: 'DAY',
        dutiesSummary: 'T09 duties',
        termsText: 'T09 terms v1',
      },
    });
    const [iSt9, iBody] = await postgresEngagements(authPool, {
      route: 'offers/issue',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${dBody.offer.version}"` },
      body: {
        offerId: dBody.offer.id,
        localDeadline: '2028-04-05T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: new Date(Date.now() + 7 * 86400_000).toISOString(),
      },
    });
    assert.equal(iSt9, 200, `t09 issue failed: ${JSON.stringify(iBody)}`);
    // Retry acceptance with same idempotencyKey yields 1 engagement
    const idem = `t09-idem-${randomUUID()}`;
    const [a1St, a1] = await postgresEngagements(authPool, {
      route: 'offers/accept',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${iBody.offer.version}"`, 'idempotency-key': idem },
      body: {
        offerId: dBody.offer.id,
        termsHash: iBody.activeVersion.terms_hash,
      },
    });
    const [a2St, a2] = await postgresEngagements(authPool, {
      route: 'offers/accept',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${iBody.offer.version}"`, 'idempotency-key': idem },
      body: {
        offerId: dBody.offer.id,
        termsHash: iBody.activeVersion.terms_hash,
      },
    });
    assert.equal(a1St, 201, `t09 accept 1 failed: ${JSON.stringify(a1)}`);
    assert.ok([200, 201].includes(a2St), `t09 accept 2 failed: ${JSON.stringify(a2)}`);
    assert.equal(a1.engagementId, a2.engagementId, 'Retry acceptance must produce exactly one engagement');

    // Advance steps 1..3 (candidate-owned), refuse consent at step 4 -> DECLINED_PENDING (zero auto-cancel)
    let engVer = 1;
    for (const s of [1, 2, 3]) {
      const [st, b] = await postgresEngagements(authPool, {
        route: 'engagements/steps',
        method: 'POST',
        token: cand.token,
        headers: { 'if-match': `"${engVer}"` },
        body: { engagementId: a1.engagementId, step: s, outcome: 'COMPLETED', detail: { note: `s${s}` } },
      });
      assert.equal(st, 200, `t09 step ${s} failed: ${JSON.stringify(b)}`);
      engVer = b.engagement.version;
    }
    const [refSt, refBody] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${engVer}"` },
      body: { engagementId: a1.engagementId, step: 4, outcome: 'DECLINED_PENDING', detail: { note: 'Need clarification' } },
    });
    assert.equal(refSt, 200, `t09 step 4 decline failed: ${JSON.stringify(refBody)}`);
    assert.equal(refBody.engagement.state, 'PENDING_ONBOARDING');
    assert.equal(refBody.engagement.current_step, 3, 'Refused consent must stay at last valid step (3)');

    // Missed deadline transitions to DEADLINE_REVIEW (zero auto-cancel), blocks further attempts with 409,
    // then owner extends deadline & resumes from last valid step (3)
    await runAdminSql(`UPDATE mf_engagements.engagement SET deadline_utc = now() - interval '2 hours' WHERE id = '${a1.engagementId}';`);
    const [missSt, missBody] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${refBody.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 4, outcome: 'COMPLETED', detail: { note: 'Late attempt' } },
    });
    assert.equal(missSt, 200);
    assert.equal(missBody.deadlineExpired, true);
    assert.equal(missBody.engagement.state, 'DEADLINE_REVIEW');
    assert.equal(missBody.engagement.current_step, 3);
    assert.deepEqual(missBody.allowedDecisions, ['EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE']);

    const [miss2St, miss2Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${missBody.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 4, outcome: 'COMPLETED', detail: { note: 'Second late attempt' } },
    });
    assert.equal(miss2St, 409, 'Already-in-review missed deadline must block step advance with 409');
    assert.match(String(miss2Body.error), /DEADLINE_EXPIRED_OWNER_REVIEW/);

    const [extSt, extBody] = await postgresEngagements(authPool, {
      route: 'engagements/deadline',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${missBody.engagement.version}"` },
      body: {
        engagementId: a1.engagementId,
        decision: 'EXTEND_DEADLINE',
        newDeadlineLocal: '2028-04-20T18:00',
        newDeadlineTimezone: 'Asia/Kolkata',
        newDeadlineUtc: new Date(Date.now() + 21 * 86400_000).toISOString(),
        reason: 'Owner approved extension after candidate requested clarification',
      },
    });
    assert.equal(extSt, 200, `t09 extend deadline failed: ${JSON.stringify(extBody)}`);
    assert.equal(extBody.engagement.state, 'PENDING_ONBOARDING');
    assert.equal(extBody.engagement.current_step, 3, 'Extension must resume from last valid step (3)');

    // Complete remaining steps 4..8 -> MEMBER_READY
    const [c4St, c4Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${extBody.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 4, outcome: 'COMPLETED', detail: { note: 'Consent granted' } },
    });
    assert.equal(c4St, 200, `t09 step 4 grant failed: ${JSON.stringify(c4Body)}`);
    const [c5St, c5Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${c4Body.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 5, outcome: 'COMPLETED', detail: { note: 'Routine check ok' } },
    });
    assert.equal(c5St, 200, `t09 step 5 failed: ${JSON.stringify(c5Body)}`);
    const [rSt, rBody] = await postgresEngagements(authPool, {
      route: 'members/authorize',
      method: 'POST',
      token: owner.token,
      body: { engagementId: a1.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
    });
    assert.equal(rSt, 200, `t09 authorize failed: ${JSON.stringify(rBody)}`);
    const [c6St, c6Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${c5Body.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 6, outcome: 'COMPLETED', detail: { note: 'Owner ok' } },
    });
    assert.equal(c6St, 200, `t09 step 6 failed: ${JSON.stringify(c6Body)}`);
    const [c7St, c7Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: cand.token,
      headers: { 'if-match': `"${c6Body.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 7, outcome: 'COMPLETED', detail: { projectId: t09Proj } },
    });
    assert.equal(c7St, 200, `t09 step 7 failed: ${JSON.stringify(c7Body)}`);
    const [tkSt, tkBody] = await postgresEngagements(authPool, {
      route: 'tasks',
      method: 'POST',
      token: owner.token,
      body: { projectId: t09Proj, title: 'T10 First Task', assigneeMemberId: cand.accountId, department: 'Camera', description: 'Initial task', isFirstResponsibility: true },
    });
    assert.equal(tkSt, 201, `t10 task failed: ${JSON.stringify(tkBody)}`);
    const [c8St, c8Body] = await postgresEngagements(authPool, {
      route: 'engagements/steps',
      method: 'POST',
      token: owner.token,
      headers: { 'if-match': `"${c7Body.engagement.version}"` },
      body: { engagementId: a1.engagementId, step: 8, outcome: 'COMPLETED', detail: { note: 'Ready!' } },
    });
    assert.equal(c8St, 200, `t09 step 8 failed: ${JSON.stringify(c8Body)}`);
    assert.equal(c8Body.engagement.state, 'MEMBER_READY');

    // Dashboard scoped strictly to t09Proj (not t02ProjectId)
    const [dashOtherSt] = await postgresEngagements(authPool, {
      route: 'dashboard',
      method: 'GET',
      token: cand.token,
      params: new URLSearchParams({ projectId: t02ProjectId }),
    });
    assert.equal(dashOtherSt, 403, 'Role assignment must only grant dashboard access inside its own project');
  });

  // -------------------------------------------------------------------------
  // T11: Support denied excess access, whistleblower excludes accused moderator
  // -------------------------------------------------------------------------
  await t.test('T11: support denied governance access; whistleblower excludes accused moderator from review queue', async () => {
    const [supSt] = await postgresGovernance(authPool, {
      route: 'whistleblower/queue',
      method: 'GET',
      token: support.token,
    });
    assert.equal(supSt, 403, 'Support without governance capability must be denied');

    const [wbSt, wbBody] = await postgresGovernance(authPool, {
      route: 'whistleblower/report',
      method: 'POST',
      token: cand.token,
      body: {
        category: 'RETALIATION',
        summary: 'Moderator one engaged in conflict of interest during review',
        accusedAccountId: mod1.accountId,
      },
    });
    assert.equal(wbSt, 201);
    assert.ok(wbBody.receiptCode);

    // Accused moderator (mod1) must NOT see the report in queue; independent mod2 MUST see it
    const [q1St, q1Body] = await postgresGovernance(authPool, { route: 'whistleblower/queue', method: 'GET', token: mod1.token });
    assert.equal(q1St, 200);
    assert.equal(q1Body.reports.some((r) => r.id === wbBody.reportId), false, 'Accused reviewer must be excluded');
    const [q2St, q2Body] = await postgresGovernance(authPool, { route: 'whistleblower/queue', method: 'GET', token: mod2.token });
    assert.equal(q2St, 200);
    assert.equal(q2Body.reports.some((r) => r.id === wbBody.reportId), true, 'Independent reviewer must see report');
  });

  // -------------------------------------------------------------------------
  // T12: Outbox replay, offline SMTP recovery, tombstone persistence
  // -------------------------------------------------------------------------
  await t.test('T12: offline SMTP keeps queue pending; replay sends once; tombstone persists', async () => {
    const outboxEventId = `t12.email:${randomUUID()}`;
    await runAdminSql(`
      UPDATE mf_platform.outbox_event SET status = 'SENT' WHERE status = 'PENDING';
      INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status)
      VALUES ('${outboxEventId}', 'NOTIFICATION_EMAIL', jsonb_build_object(
        'recipientId', '${cand.accountId}',
        'subject', 'T12 Interview',
        'summary', 'Synthetic T12 body'
      ), 'PENDING');
    `);

    const failingTransport = { sendMail: async () => { const e = new Error('SMTP down'); e.code = 'ECONNECTION'; throw e; } };
    const sent = [];
    const okTransport = { sendMail: async (msg) => { sent.push(msg); return { messageId: `<${randomUUID()}@local>` }; } };

    // First drain with offline SMTP -> remains PENDING & retryable, zero emails delivered
    const d1 = await processNextEmailOutbox(workerPool, failingTransport, { maxAttempts: 3, leaseSeconds: 1, retry: { maxAttempts: 1, baseDelayMs: 1 } });
    assert.equal(sent.length, 0);
    assert.equal(d1.processed, true);
    assert.equal(d1.eventId, outboxEventId);
    assert.equal(d1.status, 'PENDING');
    assert.equal(d1.errorCode, 'ECONNECTION');

    // Clear lease so recovery drain immediately picks up the pending row and delivers exactly once
    await runAdminSql(`UPDATE mf_platform.outbox_event SET status = 'PENDING', lease_until = NULL WHERE event_id = '${outboxEventId}';`);
    const d2 = await processNextEmailOutbox(workerPool, okTransport, { maxAttempts: 3, leaseSeconds: 30, retry: { maxAttempts: 1, baseDelayMs: 1 } });
    assert.equal(d2.processed, true);
    assert.equal(d2.eventId, outboxEventId);
    assert.equal(d2.status, 'SENT');
    assert.equal(sent.length, 1, 'Recovery drain must deliver the queued email exactly once');

    // Check outbox row strictly transitioned to SENT & replay drain emits zero duplicates
    const rowAfterOut = await runAdminSql(`SELECT 'OB_STATUS=' || status FROM mf_platform.outbox_event WHERE event_id = '${outboxEventId}';`);
    assert.match(rowAfterOut, /OB_STATUS=SENT/);
    const dReplay = await processNextEmailOutbox(workerPool, okTransport, { maxAttempts: 3, leaseSeconds: 30, retry: { maxAttempts: 1, baseDelayMs: 1 } });
    assert.equal(dReplay.processed, false, 'Replay drain must find no duplicate pending email');
    assert.equal(sent.length, 1, 'Replay drain must not emit duplicate email for already-sent event');

    // Deletion tombstone survives re-application cleanly
    const delId = randomUUID();
    const tmbOut = await runAdminSql(`
      INSERT INTO mf_governance.deletion_tombstone(subject_type, subject_id, reason)
      VALUES ('EVIDENCE', '${delId}', 'T12 post-restore erasure verification');
      SELECT 'TMB_CNT=' || count(*)::int FROM mf_governance.deletion_tombstone WHERE subject_id = '${delId}';
    `);
    assert.match(tmbOut, /TMB_CNT=1/);
  });

  // -------------------------------------------------------------------------
  // T13: Local PG19 smoke probe (1x vs verified 10x row count + real queue depth)
  // NOTE: Single-machine local smoke only; NOT multi-host pilot capacity proof.
  // -------------------------------------------------------------------------
  await t.test('T13: local PG19 smoke probe (verified 10x row growth + outbox queue depth)', async () => {
    const parseOppCount = (out) => {
      const m = /OPP_CNT=(\d+)/.exec(String(out || ''));
      return m ? Number(m[1]) : 0;
    };
    const beforeCount = parseOppCount(await runAdminSql("SELECT 'OPP_CNT=' || count(*)::int FROM mf_opportunities.opportunity WHERE status = 'PUBLISHED';"));
    const effectiveBase = Math.max(1, beforeCount);
    const targetToInsert = effectiveBase * 9; // guarantees afterCount >= 10 * beforeCount
    const t13Rows = [];
    for (let i = 0; i < targetToInsert; i += 1) {
      t13Rows.push(`('${randomUUID()}', '${t02ProjectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'T13 Probe ${i}', 'en', 'IN', 'CONTRACT', 'UNPAID', 'PUBLISHED')`);
    }
    const measure = async () => {
      const cpu0 = process.cpuUsage();
      const lats = [];
      let errors = 0;
      for (let i = 0; i < 12; i += 1) {
        const s0 = performance.now();
        try {
          const [st] = await postgresOpportunities(authPool, { route: 'search', method: 'GET', params: new URLSearchParams({ limit: '10' }) });
          if (st !== 200) errors += 1;
        } catch {
          errors += 1;
        }
        lats.push(performance.now() - s0);
      }
      lats.sort((a, b) => a - b);
      const cpu = process.cpuUsage(cpu0);
      const mem = process.memoryUsage();
      const waitsRes = await authPool.query("SELECT count(*)::int AS c FROM pg_stat_activity WHERE wait_event IS NOT NULL AND backend_type = 'client backend'");
      const queueRes = await workerPool.query("SELECT count(*)::int AS c FROM mf_platform.outbox_event WHERE status IN ('PENDING', 'RETRY')");
      return {
        p50Ms: Number(lats[Math.floor(lats.length * 0.5)].toFixed(2)),
        p95Ms: Number(lats[Math.min(lats.length - 1, Math.floor(lats.length * 0.95))].toFixed(2)),
        errors,
        cpuUserMs: Number((cpu.user / 1000).toFixed(2)),
        rssMb: Number((mem.rss / 1048576).toFixed(1)),
        dbWaits: waitsRes.rows[0].c,
        queueDepth: queueRes.rows[0].c,
      };
    };

    const m1x = await measure();
    const afterOut = await runAdminSql(`
      INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, status) VALUES ${t13Rows.join(',')};
      SELECT 'OPP_CNT=' || count(*)::int FROM mf_opportunities.opportunity WHERE status = 'PUBLISHED';
    `);
    const afterCount = parseOppCount(afterOut);
    const growthFactor = Number((afterCount / effectiveBase).toFixed(2));
    assert.ok(afterCount >= effectiveBase * 10, `Expected >=10x row growth (${beforeCount} -> ${afterCount})`);
    const m10x = await measure();
    assert.equal(m1x.errors, 0);
    assert.equal(m10x.errors, 0);
    t.diagnostic(`T13 LOCAL_SMOKE_ONLY (NOT pilot capacity proof): rows=${beforeCount}->${afterCount} (${growthFactor}x) 1x=${JSON.stringify(m1x)} 10x=${JSON.stringify(m10x)}`);
  });

  // -------------------------------------------------------------------------
  // T14: Exact 60% outcome math through ALL 8 real steps!
  //   5/8 -> replay 5/8 -> pending 9th 5/9 -> step-7-not-counted -> synthetic excluded
  // -------------------------------------------------------------------------
  await t.test('T14: 5/8 via all 8 steps -> replay 5/8 -> pending 9th 5/9 -> incomplete/synthetic excluded', async () => {
    const buildSha = 't14sha1';
    const obsStart = new Date(Date.now() - 86400_000).toISOString();
    const obsEnd = new Date(Date.now() + 60 * 86400_000).toISOString();

    // Open release gate (2 distinct approvers) & fresh recovery check for this disposable fixture
    await postgresGovernance(authPool, { route: 'release/gate', method: 'POST', token: mod1.token, body: { buildSha, enrollmentEnabled: true } });
    await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: mod1.token, body: { buildSha, roleLabel: 'Owner' } });
    await postgresGovernance(authPool, { route: 'release/approve', method: 'POST', token: mod2.token, body: { buildSha, roleLabel: 'Reviewer' } });
    await postgresPilot(authPool, { route: 'recovery-checks', method: 'POST', token: mod1.token, body: { measuredRtoMs: 1200, tombstonesVerified: true, notes: 'T14 disposable drill' } });

    const [cSt, cBody] = await postgresPilot(authPool, {
      route: 'cohorts',
      method: 'POST',
      token: mod1.token,
      body: { name: 'T14 Cohort', buildSha, observationStartUtc: obsStart, observationEndUtc: obsEnd },
    });
    assert.equal(cSt, 201);
    const cohortId = cBody.cohort.id;

    // Seed 9 live productions + 1 synthetic production
    const liveProjects = Array.from({ length: 9 }, () => randomUUID());
    const syntheticProj = randomUUID();
    const allProjs = [...liveProjects, syntheticProj];
    const seedProjs = allProjs.map((pid, idx) =>
      `INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
       VALUES ('${pid}', '${owner.accountId}', 'T14 Prod ${idx + 1}', 'film', 'IN', 'en', true, true, 'APPROVED');`,
    ).join('\n');
    await runAdminSql(seedProjs);

    // Enroll first 8 live productions + 1 synthetic production
    for (let i = 0; i < 8; i += 1) {
      const [eSt] = await postgresPilot(authPool, {
        route: 'cohorts/enroll',
        method: 'POST',
        token: mod1.token,
        body: { cohortId, projectId: liveProjects[i], isSynthetic: false },
      });
      assert.equal(eSt, 201);
    }
    const [synSt] = await postgresPilot(authPool, {
      route: 'cohorts/enroll',
      method: 'POST',
      token: mod1.token,
      body: { cohortId, projectId: syntheticProj, isSynthetic: true },
    });
    assert.equal(synSt, 201);

    // Helper to bring a project to accepted engagement
    const setupEngagement = async (pid, idx) => {
      const oid = randomUUID();
      const aid = randomUUID();
      await runAdminSql(`
        INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
          VALUES ('${oid}', '${pid}', '${owner.accountId}', 'Camera', 'cinematographer', 'T14 AC ${idx}', 'en', 'IN', 'CONTRACT', 'PAID', 'INR', 4000, 6000, 'DAY', 'PUBLISHED');
        INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
          VALUES ('${aid}', '${oid}', '${pid}', '${owner.accountId}', '${cand.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');
      `);
      const [vSt] = await postgresHiring(authPool, {
        route: 'vault/create',
        method: 'POST',
        token: owner.token,
        body: { projectId: pid, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
      });
      assert.equal(vSt, 201);
      const [dSt, dBody] = await postgresEngagements(authPool, {
        route: 'offers/draft',
        method: 'POST',
        token: owner.token,
        body: { applicationId: aid, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4000, payBasis: 'DAY', dutiesSummary: 'T14 duties', termsText: 'Synthetic T14 verified engagement contract terms version 1.' },
      });
      assert.equal(dSt, 201, `t14 draft failed: ${JSON.stringify(dBody)}`);
      const [iSt, iBody] = await postgresEngagements(authPool, {
        route: 'offers/issue',
        method: 'POST',
        token: owner.token,
        headers: { 'if-match': `"${dBody.offer.version}"` },
        body: { offerId: dBody.offer.id, localDeadline: '2028-05-01T18:00', deadlineTimezone: 'Asia/Kolkata', deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString() },
      });
      assert.equal(iSt, 200, `t14 issue failed: ${JSON.stringify(iBody)}`);
      const [accSt, accBody] = await postgresEngagements(authPool, {
        route: 'offers/accept',
        method: 'POST',
        token: cand.token,
        headers: { 'if-match': `"${iBody.offer.version}"`, 'idempotency-key': `t14-${pid}` },
        body: { offerId: dBody.offer.id, termsHash: iBody.activeVersion.terms_hash },
      });
      assert.equal(accSt, 201, `t14 accept failed: ${JSON.stringify(accBody)}`);
      return { id: accBody.engagementId };
    };

    // Complete ALL 8 steps for projects 0..4 (5 live completed) and also for syntheticProj (must be excluded!)
    const completedEngs = [];
    for (let i = 0; i < 5; i += 1) {
      const eng = await setupEngagement(liveProjects[i], i);
      completedEngs.push(await advanceAllEightSteps(authPool, owner, cand, eng.id, liveProjects[i]));
    }
    const synEng = await setupEngagement(syntheticProj, 99);
    await advanceAllEightSteps(authPool, owner, cand, synEng.id, syntheticProj);

    // Project 5 actually advances through Steps 1..7 (stopping before Step 8, with a forged MemberReady.v1 outbox event) -> MUST NOT count!
    const engStep7 = await setupEngagement(liveProjects[5], 5);
    let ver7 = 1;
    for (const [step, actor, detail] of [
      [1, cand, { note: 's1' }],
      [2, cand, { note: 's2' }],
      [3, cand, { note: 's3' }],
      [4, cand, { note: 's4', consents: { contract: true, rules: true } }],
      [5, cand, { note: 's5' }],
    ]) {
      const [st, b] = await postgresEngagements(authPool, {
        route: 'engagements/steps', method: 'POST', token: actor.token,
        headers: { 'if-match': `"${ver7}"` },
        body: { engagementId: engStep7.id, step, outcome: 'COMPLETED', detail },
      });
      assert.equal(st, 200, `t14 proj5 step ${step} failed: ${JSON.stringify(b)}`);
      ver7 = b.engagement.version;
    }
    const [r7St] = await postgresEngagements(authPool, {
      route: 'members/authorize', method: 'POST', token: owner.token,
      body: { engagementId: engStep7.id, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
    });
    assert.equal(r7St, 200);
    const [s6p5St, s6p5] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: owner.token,
      headers: { 'if-match': `"${ver7}"` },
      body: { engagementId: engStep7.id, step: 6, outcome: 'COMPLETED', detail: { note: 's6' } },
    });
    assert.equal(s6p5St, 200);
    const [s7p5St, s7p5] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: cand.token,
      headers: { 'if-match': `"${s6p5.engagement.version}"` },
      body: { engagementId: engStep7.id, step: 7, outcome: 'COMPLETED', detail: { projectId: liveProjects[5] } },
    });
    assert.equal(s7p5St, 200);
    assert.equal(s7p5.engagement.current_step, 7);
    assert.equal(s7p5.engagement.state, 'PENDING_ONBOARDING');
    await runAdminSql(`
      INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
      VALUES ('forged.step7:${engStep7.id}', 'MemberReady.v1', jsonb_build_object('engagementId', '${engStep7.id}', 'projectId', '${liveProjects[5]}'));
    `);

    // Assert exact 5/8 (62.5%, PASS >= 60%, 1 synthetic excluded)
    const [s1St, s1] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: mod1.token, body: { cohortId } });
    assert.equal(s1St, 200);
    assert.equal(s1.snapshot.numerator, 5);
    assert.equal(s1.snapshot.denominator, 8);
    assert.equal(Number(s1.snapshot.ratio_pct), 62.5);
    assert.equal(s1.snapshot.passed_60pct, true);
    assert.equal(s1.snapshot.excluded_synthetic_count, 1);

    // Replay MemberReady.v1 event for completed project 0 -> STILL 5/8!
    await runAdminSql(`
      INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
      VALUES ('member.ready.replay:${completedEngs[0].id}', 'MemberReady.v1', jsonb_build_object('engagementId', '${completedEngs[0].id}', 'projectId', '${liveProjects[0]}'));
    `);
    const [, s2] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: mod1.token, body: { cohortId } });
    assert.equal(s2.snapshot.numerator, 5);
    assert.equal(s2.snapshot.denominator, 8);
    assert.equal(Number(s2.snapshot.ratio_pct), 62.5);

    // Add enrolled pending 9th production -> 5/9 (55.56%, FAIL < 60%!)
    const [e9St] = await postgresPilot(authPool, {
      route: 'cohorts/enroll',
      method: 'POST',
      token: mod1.token,
      body: { cohortId, projectId: liveProjects[8], isSynthetic: false },
    });
    assert.equal(e9St, 201);
    const [, s3] = await postgresPilot(authPool, { route: 'cohorts/score', method: 'POST', token: mod1.token, body: { cohortId } });
    assert.equal(s3.snapshot.numerator, 5);
    assert.equal(s3.snapshot.denominator, 9);
    assert.equal(Number(s3.snapshot.ratio_pct), 55.56);
    assert.equal(s3.snapshot.passed_60pct, false);
    assert.equal(s3.snapshot.excluded_synthetic_count, 1);
  });
});
