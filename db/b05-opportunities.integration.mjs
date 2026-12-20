import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('AT-B05-PG projects, episodes, role calls, RLS, assessments, sharp watermarks, and multilingual FTS search', async t => {
  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const call = async (path, body, token, expected) => {
    const res = await fetch(await app.getUrl() + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> ${json.error || res.status}`);
    return json;
  };

  // Register & verify two synthetic accounts (A = producer, B = candidate)
  const setupAccount = async (subject, email) => {
    const reg = await call('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject, email,
    }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000042', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', {
      isAdultConfirmed: true, ageYears: 28,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    return { id: reg.account.accountId, tok };
  };

  const a = await setupAccount('b05-prod-a', 'proda@example.invalid');
  const b = await setupAccount('b05-cand-b', 'candb@example.invalid');

  // MF-079 / MF-120: OpenAPI exposed; unauthenticated write denied; series-only episodes enforced in DB trigger
  const spec = await call('opportunities/openapi.json', null, null, 200);
  assert.ok(spec.paths['/api/v1/opportunities/search']);
  await call('opportunities/projects', { title: 'Blocked', format: 'short', region: 'Hyderabad', primaryLanguage: 'telugu' }, null, 401);

  const shortFilm = await call('opportunities/projects', {
    title: 'Midnight Auto', format: 'short', region: 'Hyderabad', primaryLanguage: 'telugu', summary: 'No Vault thriller.',
  }, a.tok, 201);
  assert.equal(shortFilm.requiresVault, false);
  await call('opportunities/projects/episodes', { projectId: shortFilm.id, episodeNumber: 1, title: 'Pilot' }, a.tok, 400);

  const series = await call('opportunities/projects', {
    title: 'Studio 9', format: 'series', region: 'Hyderabad', primaryLanguage: 'telugu',
  }, a.tok, 201);
  const ep1 = await call('opportunities/projects/episodes', { projectId: series.id, episodeNumber: 1, title: 'Pilot' }, a.tok, 201);
  assert.equal(ep1.episodeNumber, 1);

  // Runtime role cannot self-verify publisher or approve evidence (column-level least privilege!)
  await assert.rejects(
    db.authPool.query("UPDATE mf_opportunities.project SET publisher_verified=true, evidence_status='APPROVED'"),
    { code: '42501' },
  );

  // MF-081 / MF-082: inverted range & paid internship missing period rejected
  await call('opportunities/create', {
    projectId: shortFilm.id, craftId: 'cinematographer', title: 'Bad Pay',
    engagementType: 'FREELANCE', payStatus: 'PAID', currency: 'INR', amountMin: 5000, amountMax: 1000, payBasis: 'DAY',
  }, a.tok, 400);
  await call('opportunities/create', {
    projectId: shortFilm.id, craftId: 'editor', title: 'Intern',
    engagementType: 'INTERNSHIP', payStatus: 'PAID', currency: 'INR', amountMin: 5000, amountMax: 8000, payBasis: 'MONTH',
  }, a.tok, 400);

  const opp1 = await call('opportunities/create', {
    projectId: shortFilm.id, craftId: 'cinematographer', title: 'Director of Photography',
    duties: 'Shoot 4 night exteriors.', engagementType: 'FREELANCE', payStatus: 'PAID',
    currency: 'INR', amountMin: 2000, amountMax: 3000, payBasis: 'DAY',
  }, a.tok, 201);
  const opp2 = await call('opportunities/create', {
    projectId: series.id, craftId: 'editor', title: 'Episode Editor',
    duties: 'Edit pilot assembly.', engagementType: 'VOLUNTEER', payStatus: 'UNPAID', expensesNote: 'Meals covered.',
  }, a.tok, 201);

  // Unverified publisher cannot publish (403)
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'REVIEW', expectedVersion: 1 }, a.tok, 200);
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, a.tok, 403);

  // Unverified/draft calls NEVER appear in public search (MF-157)
  const emptySearch = await call('opportunities/search?q=DP', null, null, 200);
  assert.equal(emptySearch.total, 0);

  // 0019: Ordinary user & owner self-approval MUST FAIL on b05_admin (403)
  await call('opportunities/admin/review', { action: 'LIST' }, a.tok, 403);
  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: shortFilm.id, evidenceRef: 'self' }, a.tok, 403);

  // Provision independent reviewer C with timed 'opportunities' grant + session-bound MFA assertion
  const c = await setupAccount('b05-rev-c', 'revc@example.invalid');
  db.stop();
  db.sql(`
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
    VALUES ('${c.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now(), now() + interval '15 minutes'
    FROM mf_identity.session WHERE account_id = '${c.id}' AND revoked_at IS NULL LIMIT 1;
  `);
  db.start();
  await app.close();
  app = await startApi({ port: 0, authPool: db.authPool });

  // Reviewer C approves both projects via real b05_admin SECURITY DEFINER route (zero direct table UPDATE!)
  const queue = await call('opportunities/admin/review', { action: 'LIST' }, c.tok, 200);
  assert.equal(queue.projects.length, 2);
  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: shortFilm.id, evidenceRef: 'ev_short_1' }, c.tok, 200);
  await call('opportunities/admin/review', { action: 'APPROVE_PROJECT', projectId: series.id, evidenceRef: 'ev_series_1' }, c.tok, 200);

  // Publish both calls with NO Vault!
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, a.tok, 200);
  await call('opportunities/transition', { opportunityId: opp2.id, nextStatus: 'REVIEW', expectedVersion: 1 }, a.tok, 200);
  await call('opportunities/transition', { opportunityId: opp2.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, a.tok, 200);

  // Detail endpoint + MF-080 application draft preservation on PAUSE
  const detail = await call('opportunities/detail?id=' + opp1.id, null, b.tok, 200);
  assert.equal(detail.opportunity.title, 'Director of Photography');
  const savedDraft = await call('opportunities/drafts', { opportunityId: opp1.id, coverNote: 'My draft reel note' }, b.tok, 200);
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PAUSED', expectedVersion: 3 }, a.tok, 200);
  await call('opportunities/drafts/submit', { draftId: savedDraft.id }, b.tok, 409);
  const reloadedDrafts = await call('opportunities/drafts', null, b.tok, 200);
  assert.equal(reloadedDrafts.drafts[0].coverNote, 'My draft reel note');
  // Resume PUBLISHED so search tests see both calls
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PUBLISHED', expectedVersion: 4 }, a.tok, 200);

  // Stale browser version cannot close/republish (409 VERSION_CONFLICT)
  await call('opportunities/transition', { opportunityId: opp1.id, nextStatus: 'PAUSED', expectedVersion: 2 }, a.tok, 409);

  // MF-156 / MF-158: multilingual alias search ("DP" finds cinematographer!) + keyset cursor pagination
  const dpSearch = await call('opportunities/search?q=DP&limit=1', null, null, 200);
  assert.equal(dpSearch.total, 1);
  assert.equal(dpSearch.items[0].craftId, 'cinematographer');

  const page1 = await call('opportunities/search?limit=1', null, null, 200);
  assert.equal(page1.total, 2);
  assert.equal(page1.items.length, 1);
  assert.ok(page1.nextCursor);

  const page2 = await call('opportunities/search?limit=1&cursor=' + encodeURIComponent(page1.nextCursor), null, null, 200);
  assert.equal(page2.items.length, 1);
  assert.notEqual(page1.items[0].id, page2.items[0].id);

  // Tampered or scope-changed cursor rejected (400 INVALID_CURSOR)
  await call('opportunities/search?limit=1&payStatus=PAID&cursor=' + encodeURIComponent(page1.nextCursor), null, null, 400);
  await call('opportunities/search?limit=1&cursor=' + encodeURIComponent(page1.nextCursor), null, b.tok, 400);

  // MF-157: blocking A hides A's published calls from B's search counts & results!
  await call('profile/block', { blockedId: a.id }, b.tok, 200);
  assert.equal((await call('opportunities/search', null, b.tok, 200)).total, 0);

  // Account B cannot see A's private project list under forced RLS
  assert.equal((await call('opportunities/projects', null, b.tok, 200)).projects.length, 0);

  // MF-089 / MF-150: anti-free-labor cap holds excessive unpaid task; room invite confers zero Vault membership
  const heldTask = await call('opportunities/assessments/tasks', {
    opportunityId: opp1.id, craftId: 'cinematographer', title: 'Full feature shoot',
    durationMinutes: 600, paid: false, productionUseDisallowed: false,
  }, a.tok, 201);
  assert.equal(heldTask.status, 'HELD_FOR_REVIEW');
  assert.equal(heldTask.holdReason, 'ANTI_FREE_LABOR_CAP');

  const confTask = await call('opportunities/assessments/tasks', {
    opportunityId: opp1.id, craftId: 'cinematographer', title: 'Secret scene',
    durationMinutes: 45, paid: false, confidential: true, productionUseDisallowed: true,
  }, a.tok, 201);
  assert.equal(confTask.requiresAssessmentRoom, true);
  const inv = await call('opportunities/assessments/room-invite', {
    taskId: confTask.id, applicantId: b.id, assignedAssetIds: ['scene-1'], ttlMinutes: 30,
  }, a.tok, 201);
  assert.equal(inv.confersVaultMembership, false);
  await call('opportunities/assessments/room-open', { inviteId: inv.id, assetId: 'scene-1' }, b.tok, 200);
  await call('opportunities/assessments/room-open', { inviteId: inv.id, assetId: 'scene-1', listVault: true }, b.tok, 403);
  await call('opportunities/assessments/room-open', { inviteId: inv.id, assetId: 'unassigned' }, b.tok, 403);

  // MF-091: full attempt -> human evaluation (advisory separated) -> independent appeal (rejects original evaluator)
  const att = await call('opportunities/assessments/attempt', { taskId: confTask.id, submissionSummary: 'Audition v1' }, b.tok, 201);
  await call('opportunities/assessments/evaluate', { attemptId: att.id, score: 82, notes: 'Clear pacing', advisorySuggestion: 'AI: 90' }, a.tok, 200);
  await call('opportunities/assessments/appeal', { attemptId: att.id, reason: 'Rubric check', reviewerId: a.id }, b.tok, 409);
  const appeal = await call('opportunities/assessments/appeal', { attemptId: att.id, reason: 'Rubric check', reviewerId: c.id }, b.tok, 201);
  assert.equal(appeal.reviewerId, c.id);

  // Evidence withdrawal immediately removes project role calls from public search!
  await call('opportunities/admin/review', { action: 'WITHDRAW_PROJECT', projectId: shortFilm.id }, c.tok, 200);
  assert.equal((await call('opportunities/search?q=DP', null, null, 200)).total, 0);

  // MF-090: real sharp PNG watermark returns distinct SHA-256 per evaluator & null originalUrl
  const wm1 = await call('opportunities/assessments/watermark', { evaluatorAlias: 'EV-01' }, a.tok, 200);
  const wm2 = await call('opportunities/assessments/watermark', { evaluatorAlias: 'EV-02' }, a.tok, 200);
  assert.notEqual(wm1.sha256, wm2.sha256);
  assert.equal(wm1.originalUrl, null);
  assert.match(wm1.dataUrl, /^data:image\/png;base64,/);

  // Fail closed (503) if RLS is disabled
  if(process.env.MANFUND_REVIEW_BROWSER==='1') {
    for(const [account,handle] of [[a,'reviewowner'],[c,'reviewuser']]) {
      await call('profile/handles/reserve',{handle},account.tok,201);
      await call('profile/create',{stageName:handle},account.tok,201);
    }
    const ownReviewProject=await call('opportunities/projects',{title:'Reviewer own project',format:'short',region:'Hyderabad',primaryLanguage:'telugu'},c.tok,201);
    await call('opportunities/admin/review',{action:'APPROVE_PROJECT',projectId:ownReviewProject.id,evidenceRef:'ev_synthetic_self'},c.tok,403);
    const {checkB04Browser}=await import('./b04-browser.mjs');
    await checkB04Browser(await app.getUrl(),a.tok,c.tok,{script:'tools/review-user-browser.py'});
  }
  db.stop();
  db.sql('ALTER TABLE mf_opportunities.opportunity DISABLE ROW LEVEL SECURITY;');
  db.start();
  await call('opportunities/search', null, null, 503);
});
