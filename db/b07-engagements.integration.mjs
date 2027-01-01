import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';

const sha = v => createHash('sha256').update(v).digest();
const shaHex = v => createHash('sha256').update(v).digest('hex');

async function buildSeedSql({ accountId, sessionId, token, email, stageName, handle, verifiedId = false, expiredId = false, mfa = false }) {
  const sub = `b07-${randomUUID().slice(0, 8)}`;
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
      VALUES ('${accountId}', '${stageName}', 'Synthetic B07 test account');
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

function makeActor(opts) {
  return { accountId: randomUUID(), sessionId: randomUUID(), token: randomBytes(24).toString('base64url'), ...opts };
}

test('B07 T08/T09/T10/T12 end-to-end: offers, idempotency, 8-step onboarding, deadline race, watermarked preview, live revocation, DAG, roster & audit', async t => {
  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 2 });
  authPool.on('error', () => {});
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
  t.after(() => authPool.end().catch(() => {}));

  const owner = makeActor({ email: 'owner.b07@example.invalid', stageName: 'Director Rao', handle: 'director_b07', mfa: true });
  const candA = makeActor({ email: 'canda.b07@example.invalid', stageName: 'Asha Camera', handle: 'asha_b07', verifiedId: true, mfa: true });
  const candB = makeActor({ email: 'candb.b07@example.invalid', stageName: 'Vikram Sound', handle: 'vikram_b07', verifiedId: true, mfa: true });
  const candProv = makeActor({ email: 'prov.b07@example.invalid', stageName: 'Prov Artist', handle: 'prov_b07', verifiedId: true, mfa: true });
  const candExp = makeActor({ email: 'exp.b07@example.invalid', stageName: 'Exp Artist', handle: 'exp_b07', verifiedId: true, expiredId: true, mfa: true });
  const outsider = makeActor({ email: 'out.b07@example.invalid', stageName: 'Outsider', handle: 'out_b07' });

  const projectId = randomUUID();
  const oppId = randomUUID();
  const vaultId = randomUUID();
  const appA = randomUUID();
  const appB = randomUUID();
  const appProv = randomUUID();
  const appExp = randomUUID();

  const seedParts = await Promise.all([owner, candA, candB, candProv, candExp, outsider].map(buildSeedSql));
  await runAdminSql(`
    ${seedParts.join('\n')}
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${projectId}', '${owner.accountId}', 'Monsoon Nocturne', 'film', 'Hyderabad', 'te', true, true, 'APPROVED');
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
      VALUES ('${oppId}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'First AC', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES ('${vaultId}', '${projectId}', '${owner.accountId}', 'READY', true, true);
    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
      VALUES
        ('${appA}', '${oppId}', '${projectId}', '${owner.accountId}', '${candA.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}'),
        ('${appB}', '${oppId}', '${projectId}', '${owner.accountId}', '${candB.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}'),
        ('${appProv}', '${oppId}', '${projectId}', '${owner.accountId}', '${candProv.accountId}', 'PROVISIONAL_PENDING_REVIEW', 'SHORTLISTED', '${owner.accountId}'),
        ('${appExp}', '${oppId}', '${projectId}', '${owner.accountId}', '${candExp.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');
  `);

  const futureLocal = '2028-01-15T18:00';
  const futureUtc = new Date(Date.now() + 14 * 86400_000).toISOString();

  // T08-1: Unresolved provisional candidate rejected from issue EVEN with ready Vault!
  const [provDraftSt, provDraft] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: { applicationId: appProv, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4500, payBasis: 'DAY', dutiesSummary: 'AC work', termsText: 'Synthetic terms for provisional test.' },
  });
  assert.equal(provDraftSt, 201);
  const [provIssueSt, provIssueErr] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    body: { offerId: provDraft.offer.id, expectedVersion: 1, localDeadline: futureLocal, deadlineTimezone: 'Asia/Kolkata', deadlineUtc: futureUtc },
  });
  assert.equal(provIssueSt, 409);
  assert.equal(provIssueErr.error, 'PROVISIONAL_CANDIDATE_UNRESOLVED');

  // T08-2: Expired ID rejected from issue
  const [, expDraft] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: { applicationId: appExp, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5500, payBasis: 'DAY', dutiesSummary: 'AC work', termsText: 'Synthetic terms for expired ID test.' },
  });
  const [expIssueSt, expIssueErr] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    body: { offerId: expDraft.offer.id, expectedVersion: 1, localDeadline: futureLocal, deadlineTimezone: 'Asia/Kolkata', deadlineUtc: futureUtc },
  });
  assert.equal(expIssueSt, 409);
  assert.equal(expIssueErr.error, 'CANDIDATE_ID_NOT_VERIFIED');

  // T08-3: Below-range negotiation (4500 vs advertised 5000-7000) drafted & issued for A and B with headcount = 1
  const [dASt, dA] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: { applicationId: appA, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4500, payBasis: 'DAY', dutiesSummary: 'First AC principal unit', termsText: 'Below-range negotiated contract terms v1.' },
  });
  assert.equal(dASt, 201);
  const [, dB] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: { applicationId: appB, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5000, payBasis: 'DAY', dutiesSummary: 'First AC second candidate', termsText: 'Standard negotiated contract terms v1.' },
  });
  // Verify variance shown side-by-side
  const [detSt, det] = await postgresEngagements(authPool, {
    route: 'offers/detail', method: 'GET', token: owner.token, params: new URLSearchParams({ id: dA.offer.id }),
  });
  assert.equal(detSt, 200);
  assert.equal(det.offer.comparison.variance, 'BELOW_RANGE');

  // Issue both (headcount=1)
  const [iASt, iA] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    headers: { 'if-match': '"1"' },
    body: { offerId: dA.offer.id, localDeadline: futureLocal, deadlineTimezone: 'Asia/Kolkata', deadlineUtc: futureUtc },
  });
  assert.equal(iASt, 200);
  const [iBSt, iB] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    headers: { 'if-match': '"1"' },
    body: { offerId: dB.offer.id, localDeadline: futureLocal, deadlineTimezone: 'Asia/Kolkata', deadlineUtc: futureUtc },
  });
  assert.equal(iBSt, 200);

  // Outsider denied reading A's offer
  const [outSt] = await postgresEngagements(authPool, {
    route: 'offers/detail', method: 'GET', token: outsider.token, params: new URLSearchParams({ id: dA.offer.id }),
  });
  assert.equal(outSt, 404);

  // Stale If-Match rejected with 412
  const [staleSt, staleErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: candA.token,
    headers: { 'if-match': '"1"', 'idempotency-key': 'idem-stale-1' },
    body: { offerId: dA.offer.id, termsHash: iA.activeVersion.terms_hash },
  });
  assert.equal(staleSt, 412);
  assert.equal(staleErr.error, 'STALE_VERSION');

  // MF-015 / MF-093 / MASTER.md:94: Accept A + replay same Idempotency-Key + reject changed body
  const [accASt, accA] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: candA.token,
    headers: { 'if-match': `"${iA.offer.version}"`, 'idempotency-key': 'op-21' },
    body: { offerId: dA.offer.id, termsHash: iA.activeVersion.terms_hash },
  });
  assert.equal(accASt, 201);
  assert.equal(accA.state, 'PENDING_ONBOARDING');
  assert.equal(accA.nextStep, 1);

  const [replaySt, replay] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: candA.token,
    headers: { 'if-match': `"${iA.offer.version}"`, 'idempotency-key': 'op-21' },
    body: { offerId: dA.offer.id, termsHash: iA.activeVersion.terms_hash },
  });
  assert.equal(replaySt, 200);
  assert.equal(replay.replayed, true);
  assert.equal(replay.engagementId, accA.engagementId);

  const [mismatchSt, mismatch] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: candA.token,
    headers: { 'if-match': `"${iA.offer.version}"`, 'idempotency-key': 'op-21' },
    body: { offerId: dA.offer.id, termsHash: shaHex('different-terms') },
  });
  assert.equal(mismatchSt, 409);
  assert.equal(mismatch.error, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY');

  // Final headcount slot cannot be double-consumed by B!
  const [accBSt, accBErr] = await postgresEngagements(authPool, {
    route: 'offers/accept', method: 'POST', token: candB.token,
    headers: { 'if-match': `"${iB.offer.version}"`, 'idempotency-key': 'op-b-1' },
    body: { offerId: dB.offer.id, termsHash: iB.activeVersion.terms_hash },
  });
  assert.equal(accBSt, 409);
  assert.equal(accBErr.error, 'VACANCY_FILLED');

  // Zero Vault file access right after acceptance!
  const [earlyRosterSt] = await postgresEngagements(authPool, {
    route: 'roster', method: 'GET', token: candA.token, params: new URLSearchParams({ projectId }),
  });
  assert.equal(earlyRosterSt, 403);

  // T09: Out-of-order step fails; Step 1 -> 2 -> 3 -> 4 DECLINE keeps pending -> retry 4 -> 5 -> deadline race -> extend -> 6 -> 7 -> 8
  const [oopSt] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candA.token,
    body: { engagementId: accA.engagementId, step: 3 },
  });
  assert.equal(oopSt, 409);

  for (const s of [1, 2, 3]) {
    const [st] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: candA.token,
      body: { engagementId: accA.engagementId, step: s },
    });
    assert.equal(st, 200, `step ${s}`);
  }
  const [decSt, dec] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: candA.token,
    body: { engagementId: accA.engagementId, step: 4, outcome: 'DECLINED_PENDING' },
  });
  assert.equal(decSt, 200);
  assert.equal(dec.pendingReason, 'CONSENT_DECLINED');
  // Retry step 4 and complete step 5 (routine mobile, zero sensor perms!)
  for (const s of [4, 5]) {
    const [st] = await postgresEngagements(authPool, {
      route: 'engagements/steps', method: 'POST', token: candA.token,
      body: { engagementId: accA.engagementId, step: s, isMobile: true },
    });
    assert.equal(st, 200, `retry/complete step ${s}`);
  }

  // Simulate expired deadline via SQL clock_timestamp race (T09)
  await runAdminSql(`UPDATE mf_engagements.engagement SET deadline_utc = clock_timestamp() - interval '1 minute' WHERE id = '${accA.engagementId}';`);
  const [dlSt, dlRes] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: accA.engagementId, step: 6 },
  });
  assert.equal(dlSt, 200);
  assert.equal(dlRes.deadlineExpired, true);
  assert.equal(dlRes.engagement.state, 'DEADLINE_REVIEW');

  // Owner extends deadline (resumes from step 6, offer history intact)
  const [extSt, ext] = await postgresEngagements(authPool, {
    route: 'engagements/deadline', method: 'POST', token: owner.token,
    body: {
      engagementId: accA.engagementId, decision: 'EXTEND_DEADLINE',
      newDeadlineLocal: futureLocal, newDeadlineTimezone: 'Asia/Kolkata',
      newDeadlineUtc: futureUtc, reason: 'Candidate travelling on shoot day',
    },
  });
  assert.equal(extSt, 200);
  assert.equal(ext.engagement.state, 'PENDING_ONBOARDING');
  assert.equal(ext.engagement.current_step, 5);

  // Step 6: Owner authorizes department role grant (MF-100) + advances step 6
  const [authRoleSt, authRole] = await postgresEngagements(authPool, {
    route: 'members/authorize', method: 'POST', token: owner.token,
    body: { engagementId: accA.engagementId, accessTier: 'ROUTINE', scopes: ['READ_METADATA'] },
  });
  assert.equal(authRoleSt, 200);
  assert.equal(authRole.status, 'ACTIVE');
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: owner.token, body: { engagementId: accA.engagementId, step: 6 } }))[0], 200);
  assert.equal((await postgresEngagements(authPool, { route: 'engagements/steps', method: 'POST', token: candA.token, body: { engagementId: accA.engagementId, step: 7 } }))[0], 200);

  // No MemberReady.v1 before Step 8!
  await runAdminSql(`DO $$ BEGIN IF (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'MemberReady.v1') <> 0 THEN RAISE EXCEPTION 'EARLY_MEMBER_READY'; END IF; END $$;`);

  // Step 8: Owner confirms first task + emits MemberReady.v1
  const [t1St, t1] = await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candA.accountId, department: 'Camera', title: 'Prep camera package', isFirstResponsibility: true, dueDate: '2027-01-20' },
  });
  assert.equal(t1St, 201);
  const [t2St, t2] = await postgresEngagements(authPool, {
    route: 'tasks', method: 'POST', token: owner.token,
    body: { projectId, assigneeMemberId: candA.accountId, department: 'Camera', title: 'Lens collimation check' },
  });
  assert.equal(t2St, 201);
  assert.equal((await postgresEngagements(authPool, { route: 'tasks/dependency', method: 'POST', token: owner.token, body: { taskId: t1.id, dependsOnTaskId: t2.id } }))[0], 201);
  const [cycSt, cycErr] = await postgresEngagements(authPool, { route: 'tasks/dependency', method: 'POST', token: owner.token, body: { taskId: t2.id, dependsOnTaskId: t1.id } });
  assert.equal(cycSt, 409);
  assert.equal(cycErr.error, 'TASK_DEPENDENCY_CYCLE');

  const [s8St, s8] = await postgresEngagements(authPool, {
    route: 'engagements/steps', method: 'POST', token: owner.token,
    body: { engagementId: accA.engagementId, step: 8 },
  });
  assert.equal(s8St, 200);
  assert.equal(s8.memberReadyEmitted, true);
  await runAdminSql(`DO $$ BEGIN IF (SELECT count(*) FROM mf_platform.outbox_event WHERE event_type = 'MemberReady.v1') <> 1 THEN RAISE EXCEPTION 'MISSING_MEMBER_READY'; END IF; END $$;`);

  // MF-125 / MF-128 / MF-129: Folder + Doc + Watermarked Preview + Folder move + Mid-view Revocation
  const [, fRoutine] = await postgresEngagements(authPool, {
    route: 'docs/folder', method: 'POST', token: owner.token,
    body: { vaultId, name: 'Camera Schedules', visibility: 'DEPARTMENT_ONLY', department: 'Camera', requiresLockdown: false },
  });
  const [, fOwner] = await postgresEngagements(authPool, {
    route: 'docs/folder', method: 'POST', token: owner.token,
    body: { vaultId, name: 'Owner Finance', visibility: 'OWNER_ONLY', requiresLockdown: false },
  });
  const [docSt, doc] = await postgresEngagements(authPool, {
    route: 'docs/create', method: 'POST', token: owner.token,
    body: { folderId: fRoutine.id, title: 'Day 1 Camera Sheet', docKind: 'CALL_SHEET', revisionLabel: 'Rev A', pages: ['Page one synthetic camera plan.', 'Page two synthetic lens list.'] },
  });
  assert.equal(docSt, 201);

  // 0036: Add immutable Rev B and read version history (MF-125)
  const [revBSt, revB] = await postgresEngagements(authPool, {
    route: 'docs/version', method: 'POST', token: owner.token,
    body: { documentId: doc.document.id, revisionLabel: 'Rev B', pages: ['Updated page one camera plan.', 'Updated page two lens list.'] },
  });
  assert.equal(revBSt, 201);
  assert.equal(revB.version.version_number, 2);
  const [verListSt, verList] = await postgresEngagements(authPool, {
    route: 'docs/versions', method: 'GET', token: owner.token, params: new URLSearchParams({ documentId: doc.document.id }),
  });
  assert.equal(verListSt, 200);
  assert.equal(verList.versions.length, 2);

  // 0036: Task status transition by assignee + tasks/list with deps + vacancies/detail + members list
  const [tStatSt, tStat] = await postgresEngagements(authPool, {
    route: 'tasks/status', method: 'POST', token: candA.token, body: { taskId: t1.id, status: 'IN_PROGRESS' },
  });
  assert.equal(tStatSt, 200);
  assert.equal(tStat.status, 'IN_PROGRESS');
  const [tListSt, tList] = await postgresEngagements(authPool, {
    route: 'tasks/list', method: 'GET', token: owner.token, params: new URLSearchParams({ projectId }),
  });
  assert.equal(tListSt, 200);
  assert.equal(tList.dependencies.length, 1);
  const [memSt, memList] = await postgresEngagements(authPool, {
    route: 'members', method: 'GET', token: owner.token, params: new URLSearchParams({ projectId }),
  });
  assert.equal(memSt, 200);
  assert.equal(memList.members[0].roleId, authRole.id);
  const [vacSt, vac] = await postgresEngagements(authPool, {
    route: 'vacancies/detail', method: 'GET', token: owner.token, params: new URLSearchParams({ opportunityId: oppId }),
  });
  assert.equal(vacSt, 200);
  assert.equal(vac.filledCount, 1);

  const [tokSt, tok] = await postgresEngagements(authPool, {
    route: 'docs/preview-token', method: 'POST', token: candA.token,
    body: { documentVersionId: revB.version.id, ttlSeconds: 120 },
  });
  assert.equal(tokSt, 201);
  const [pg1St, pg1] = await postgresEngagements(authPool, {
    route: 'docs/preview-page', method: 'POST', token: candA.token,
    body: { previewToken: tok.previewToken, page: 1 },
  });
  assert.equal(pg1St, 200);
  const pngPrefix = 'data:image/png;base64,';
  assert.ok(pg1.imageDataUrl.startsWith(pngPrefix));
  assert.match(pg1.viewerAlias, /^MF-/);
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pg1Buf = Buffer.from(pg1.imageDataUrl.slice(pngPrefix.length), 'base64');
  assert.ok(Buffer.isBuffer(pg1Buf) && pg1Buf.length > pngMagic.length);
  assert.deepEqual(pg1Buf.subarray(0, 8), pngMagic);

  // Verify a second viewer receives distinct decoded watermarked PNG bytes for the same page
  const [ownerTokSt, ownerTok] = await postgresEngagements(authPool, {
    route: 'docs/preview-token', method: 'POST', token: owner.token,
    body: { documentVersionId: revB.version.id, ttlSeconds: 120 },
  });
  assert.equal(ownerTokSt, 201);
  const [ownerPg1St, ownerPg1] = await postgresEngagements(authPool, {
    route: 'docs/preview-page', method: 'POST', token: owner.token,
    body: { previewToken: ownerTok.previewToken, page: 1 },
  });
  assert.equal(ownerPg1St, 200);
  assert.ok(ownerPg1.imageDataUrl.startsWith(pngPrefix));
  const ownerPg1Buf = Buffer.from(ownerPg1.imageDataUrl.slice(pngPrefix.length), 'base64');
  assert.ok(Buffer.isBuffer(ownerPg1Buf) && ownerPg1Buf.length > pngMagic.length);
  assert.deepEqual(ownerPg1Buf.subarray(0, 8), pngMagic);
  assert.notEqual(ownerPg1.viewerAlias, pg1.viewerAlias);
  assert.notEqual(Buffer.compare(pg1Buf, ownerPg1Buf), 0);

  // Move doc to OWNER_ONLY folder -> page 2 MUST immediately fail even with unexpired token!
  assert.equal((await postgresEngagements(authPool, { route: 'docs/move', method: 'POST', token: owner.token, body: { documentId: doc.document.id, targetFolderId: fOwner.id } }))[0], 200);
  const [pg2DeniedSt] = await postgresEngagements(authPool, {
    route: 'docs/preview-page', method: 'POST', token: candA.token,
    body: { previewToken: tok.previewToken, page: 2 },
  });
  assert.equal(pg2DeniedSt, 403);

  // MF-137 & MF-155: Roster and Role-scoped dashboard
  const [rosterSt, roster] = await postgresEngagements(authPool, { route: 'roster', method: 'GET', token: candA.token, params: new URLSearchParams({ projectId }) });
  assert.equal(rosterSt, 200);
  assert.equal(roster.roster.length, 1);
  const [dashSt, dash] = await postgresEngagements(authPool, { route: 'dashboard', method: 'GET', token: candA.token, params: new URLSearchParams({ projectId }) });
  assert.equal(dashSt, 200);
  assert.equal(dash.view, 'CREW');
  assert.equal(dash.tasks.length, 2);

  await t.test('crew task dependencies reveal only tasks visible to that crew member', async () => {
    const [created, privateTask] = await postgresEngagements(authPool, {
      route: 'tasks', method: 'POST', token: owner.token,
      body: { projectId, assigneeMemberId: owner.accountId, department: 'Production', title: 'Owner-only planning' },
    });
    assert.equal(created, 201);
    assert.equal((await postgresEngagements(authPool, {
      route: 'tasks/dependency', method: 'POST', token: owner.token,
      body: { taskId: privateTask.id, dependsOnTaskId: t1.id },
    }))[0], 201);
    const [status, board] = await postgresEngagements(authPool, {
      route: 'tasks/list', method: 'GET', token: candA.token, params: new URLSearchParams({ projectId }),
    });
    assert.equal(status, 200);
    const visibleIds = new Set(board.tasks.map(task => task.id));
    assert.ok(board.dependencies.every(edge => visibleIds.has(edge.taskId) && visibleIds.has(edge.dependsOnTaskId)));
  });

  // Revoke role -> immediately blocks dashboard/roster/preview tokens!
  assert.equal((await postgresEngagements(authPool, { route: 'members/revoke', method: 'POST', token: owner.token, body: { roleId: authRole.id, reason: 'Wrap complete' } }))[0], 200);
  const [postRevokeRosterSt] = await postgresEngagements(authPool, { route: 'roster', method: 'GET', token: candA.token, params: new URLSearchParams({ projectId }) });
  assert.equal(postRevokeRosterSt, 403);

  await t.test('revoked task assignee cannot mutate an existing task', async () => {
    const [status] = await postgresEngagements(authPool, {
      route: 'tasks/status', method: 'POST', token: candA.token,
      body: { taskId: t1.id, status: 'DONE' },
    });
    assert.equal(status, 403);
    const [, unchanged] = await postgresEngagements(authPool, {
      route: 'tasks/list', method: 'GET', token: owner.token, params: new URLSearchParams({ projectId }),
    });
    assert.equal(unchanged.tasks.find(task => task.id === t1.id).status, 'IN_PROGRESS');
  });

  // MF-133: Hash-chained audit events recorded (including DENY), zero tokens leaked!
  const [auditSt, audit] = await postgresEngagements(authPool, { route: 'audit', method: 'GET', token: owner.token, params: new URLSearchParams({ projectId }) });
  assert.equal(auditSt, 200);
  assert.ok(audit.events.some(e => e.action === 'vault.preview.page' && e.result === 'DENY'));
  assert.ok(audit.events.every(e => !String(e.reason).includes(tok.previewToken)));
});
