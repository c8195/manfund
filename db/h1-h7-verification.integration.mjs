import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresHiring } from '../packages/hiring/postgres-hiring.mjs';
import { VAULT_HEALTH_PROBE_CONTENT, VAULT_HEALTH_PROBE_KEY } from '../packages/uploads/object-storage.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';
import { postgresOpportunities } from '../packages/opportunities/postgres-opportunities.mjs';
import { buildSebConfig, computeSebRequestHash } from '../packages/engagements/seb-lockdown.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';

const sha = v => createHash('sha256').update(v).digest();
const makeActor = (opts) => ({
  accountId: randomUUID(),
  sessionId: randomUUID(),
  token: randomBytes(24).toString('base64url'),
  ...opts,
});

function buildSeedSql({ accountId, sessionId, token, email, stageName, handle, verifiedId = false, mfa = false }) {
  const sub = `hh-${randomUUID().slice(0, 8)}`;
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
      VALUES ('${accountId}', '${stageName}', 'Synthetic H1-H7 live PG19 test');
    ${verifiedId ? `
      INSERT INTO mf_hiring.qualification(id, account_id, kind, title, status, valid_until)
      VALUES ('${randomUUID()}', '${accountId}', 'IDENTITY', 'Gov ID Verified', 'VERIFIED', now() + interval '30 days');
    ` : ''}
    ${mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessionId}', '${accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

test('H1-H7 + Senior Review fixes end-to-end on live PostgreSQL 19 (0059-0064)', async t => {
  const db = await localPostgres(t, { auth: true });
  let authPool = new Pool({ ...db.authPool.options, max: 4 });
  authPool.on('error', () => {});
  const runAdminSql = async text => {
    db.stop();
    await authPool.end().catch(() => {});
    try {
      return db.sql(`BEGIN;\n${text}\nCOMMIT;`);
    } finally {
      db.start();
      authPool = new Pool({ ...db.authPool.options, max: 4 });
      authPool.on('error', () => {});
    }
  };
  t.after(() => authPool.end().catch(() => {}));

  const owner = makeActor({ email: 'owner.h7@example.invalid', stageName: 'Director H7', handle: 'dir_h7', mfa: true });
  const cand = makeActor({ email: 'cand.h7@example.invalid', stageName: 'Crew H7', handle: 'crew_h7', verifiedId: true, mfa: true });
  const reviewer = makeActor({ email: 'rev.h7@example.invalid', stageName: 'Indep Reviewer', handle: 'rev_h7', mfa: true });
  const projectId = randomUUID();
  const oppId = randomUUID();
  const appId = randomUUID();

  await runAdminSql(`
    ${[owner, cand, reviewer].map(buildSeedSql).join('\n')}
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${projectId}', '${owner.accountId}', 'H7 Live Verification Film', 'film', 'Hyderabad', 'te', true, true, 'APPROVED');
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
      VALUES ('${oppId}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'DOP Assistant', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 7000, 'DAY', 'PUBLISHED');
    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
      VALUES ('${appId}', '${oppId}', '${projectId}', '${owner.accountId}', '${cand.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');
  `);

  // P0-01: Storage outage blocks Vault READY even when client sends storagePolicyOk=true & blocks offer issuance
  const outageStorage = { enabled: true, async getObject() { throw new Error('STORAGE_OUTAGE'); } };
  const [failVSt, failV] = await postgresHiring(authPool, {
    route: 'vault/create', method: 'POST', token: owner.token,
    body: { projectId, storagePolicyOk: true, accessPolicyOk: true },
    objectStorage: outageStorage,
  });
  assert.equal(failVSt, 201);
  assert.equal(failV.status, 'PROVISIONING');
  assert.equal(failV.lastFailureReason, 'STORAGE_PROBE_FAILED');

  // Verify provisioning check evidence was recorded
  const [listVSt, listV] = await postgresHiring(authPool, { route: 'vault', method: 'GET', token: owner.token });
  assert.equal(listVSt, 200);
  assert.equal(listV.vaults[0].provisioningChecks.length >= 2, true);
  assert.equal(listV.vaults[0].provisioningChecks.some(c => c.checkKind === 'STORAGE_PRIVATE_BOUNDARY' && c.status === 'FAIL'), true);

  // Offer issuance blocked while Vault is PROVISIONING
  const [draftSt, draft] = await postgresEngagements(authPool, {
    route: 'offers/draft', method: 'POST', token: owner.token,
    body: { applicationId: appId, engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5500, payBasis: 'DAY', dutiesSummary: 'AC work', termsText: 'Synthetic terms H7 live.' },
  });
  assert.equal(draftSt, 201);
  const [blockedIssueSt, blockedIssue] = await postgresEngagements(authPool, {
    route: 'offers/issue', method: 'POST', token: owner.token,
    body: { offerId: draft.offer.id, expectedVersion: 1, localDeadline: '2028-02-01T18:00', deadlineTimezone: 'Asia/Kolkata', deadlineUtc: new Date(Date.now() + 14 * 86400_000).toISOString() },
  });
  assert.equal(blockedIssueSt, 409);
  assert.equal(blockedIssue.error, 'VAULT_NOT_READY');

  // Finding #04: Missing object (null/404) must NOT promote Vault to READY.
  const missingProbeStorage = { enabled: true, async getObject() { return null; } };
  const [missVSt, missV] = await postgresHiring(authPool, {
    route: 'vault/create', method: 'POST', token: owner.token,
    body: { projectId },
    objectStorage: missingProbeStorage,
  });
  assert.equal(missVSt, 201);
  assert.equal(missV.status, 'PROVISIONING');
  assert.equal(missV.storageProbe.reason, 'PROBE_OBJECT_MISSING');

  // Storage recovers with valid probe fixture & private boundary -> Vault becomes READY -> provisioning evidence shows PASS
  const healthyStorage = {
    enabled: true,
    config: { quarantineBucket: 'mf-quarantine', derivativesBucket: 'mf-derivatives' },
    async getObject({ key }) {
      return key === VAULT_HEALTH_PROBE_KEY ? Buffer.from(VAULT_HEALTH_PROBE_CONTENT) : null;
    },
    async checkPrivateBoundary() {
      return true;
    },
  };
  const [okVSt, okV] = await postgresHiring(authPool, {
    route: 'vault/create', method: 'POST', token: owner.token,
    body: { projectId },
    objectStorage: healthyStorage,
  });
  assert.equal(okVSt, 201);
  assert.equal(okV.status, 'READY');
  assert.equal(okV.lastFailureReason, null);

  // P0-02: Standalone startApi WITHOUT separate `pool` argument reports 200 ready when authPool is live!
  const api = await startApi({ port: 0, authPool });
  t.after(() => api.close());
  const apiUrl = await api.getUrl();
  const readyRes = await fetch(`${apiUrl}/api/v1/health/ready`);
  assert.equal(readyRes.status, 200);
  assert.deepEqual(await readyRes.json(), { status: 'ready' });

  // P1-07: API started with staging/production profile rejects /api/v1/sandbox/* with 404
  const prevEnv = process.env.MANFUND_ENV;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevCookie = process.env.OIDC_COOKIE_SECRET;
  const prevOrigin = process.env.MANFUND_PUBLIC_ORIGIN;
  let releaseApi;
  try {
    process.env.MANFUND_ENV = 'production';
    process.env.DATABASE_URL = 'postgres://mf_auth@prod-db.internal:5432/manfund_prod';
    process.env.OIDC_COOKIE_SECRET = 'z'.repeat(32);
    process.env.MANFUND_PUBLIC_ORIGIN = 'https://manfund.in';
    releaseApi = await startApi({ port: 0, authPool });
    const releaseUrl = await releaseApi.getUrl();
    const sbxRes = await fetch(`${releaseUrl}/api/v1/sandbox/overview`);
    assert.equal(sbxRes.status, 404);
  } finally {
    await releaseApi?.close();
    if (prevEnv === undefined) delete process.env.MANFUND_ENV; else process.env.MANFUND_ENV = prevEnv;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prevDbUrl;
    if (prevCookie === undefined) delete process.env.OIDC_COOKIE_SECRET; else process.env.OIDC_COOKIE_SECRET = prevCookie;
    if (prevOrigin === undefined) delete process.env.MANFUND_PUBLIC_ORIGIN; else process.env.MANFUND_PUBLIC_ORIGIN = prevOrigin;
  }

  // 0063 H6: SEB config authz, handoff issue/consume/replay, PDF watermark 206/416, trace reveal, lockdown version check
  const [unauthSebSt] = await postgresEngagements(authPool, {
    route: 'seb/config', method: 'GET', token: reviewer.token,
    params: new URLSearchParams({ projectId }),
  });
  assert.equal(unauthSebSt, 403);

  const [hoSt, ho] = await postgresEngagements(authPool, {
    route: 'seb/handoff', method: 'POST', token: owner.token,
    body: { projectId, purpose: 'VAULT_PREVIEW', ttlSeconds: 120 },
  });
  assert.equal(hoSt, 201, JSON.stringify(ho));
  const [consumeSt, consume] = await postgresEngagements(authPool, {
    route: 'seb/handoff/consume', method: 'POST', token: owner.token,
    body: { projectId, handoffToken: ho.handoffToken, configKeyHash: ho.configKey },
  });
  assert.equal(consumeSt, 200);
  assert.equal(consume.valid, true);
  const [replaySt, replay] = await postgresEngagements(authPool, {
    route: 'seb/handoff/consume', method: 'POST', token: owner.token,
    body: { projectId, handoffToken: ho.handoffToken, configKeyHash: ho.configKey },
  });
  assert.equal(replaySt, 403);
  assert.equal(replay.reason, 'HANDOFF_REPLAYED');

  // Create lockdown folder & doc -> owner gets PDF + Range 206/416 + trace reveal works -> non-owner denied
  const [fSt, folder] = await postgresEngagements(authPool, {
    route: 'docs/folder', method: 'POST', token: owner.token,
    body: { vaultId: okV.id, name: 'Confidential Scripts', visibility: 'ALL_ACTIVE_MEMBERS', requiresLockdown: true },
  });
  assert.equal(fSt, 201);
  const [docSt, doc] = await postgresEngagements(authPool, {
    route: 'docs/create', method: 'POST', token: owner.token,
    body: { folderId: folder.id, title: 'Scene 12 Secret', docKind: 'SCRIPT', revisionLabel: 'Rev A', pages: ['INT. STUDIO - NIGHT', 'Page 2 content'] },
  });
  assert.equal(docSt, 201);

  // Unverified outsider cannot list versions of lockdown doc (B-24 fix)
  const [verDenySt] = await postgresEngagements(authPool, {
    route: 'docs/versions', method: 'GET', token: reviewer.token,
    params: new URLSearchParams({ documentId: doc.document.id }),
  });
  assert.equal(verDenySt, 403);

  // Lockdown folder MUST deny preview-token without valid SEB proof!
  const [ptNoSebSt] = await postgresEngagements(authPool, {
    route: 'docs/preview-token', method: 'POST', token: owner.token,
    body: { documentVersionId: doc.version.id, ttlSeconds: 120 },
  });
  assert.equal(ptNoSebSt, 403);

  // With valid SEB ConfigKeyHash header over full request URL -> allowed!
  const sebTestKey = 'a'.repeat(64);
  const prevLockKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
  process.env.MANFUND_LOCKDOWN_CONFIG_KEY = sebTestKey;
  const ptUrl = 'https://vault.example.invalid/api/v1/engagements/docs/preview-token';
  const pdfUrl = 'https://vault.example.invalid/api/v1/engagements/docs/watermark-pdf';
  try {
    const [ptSt, pt] = await postgresEngagements(authPool, {
      route: 'docs/preview-token', method: 'POST', token: owner.token,
      body: { documentVersionId: doc.version.id, ttlSeconds: 120 },
      requestUrl: ptUrl,
      headers: { 'x-safeexambrowser-configkeyhash': computeSebRequestHash(ptUrl, sebTestKey) },
    });
    assert.equal(ptSt, 201, JSON.stringify(pt));
    const [pdfSt, pdfBuf, pdfHeaders] = await postgresEngagements(authPool, {
      route: 'docs/watermark-pdf', method: 'POST', token: owner.token,
      body: { previewToken: pt.previewToken },
      requestUrl: pdfUrl,
      headers: {
        range: 'bytes=0-127',
        'x-safeexambrowser-configkeyhash': computeSebRequestHash(pdfUrl, sebTestKey),
      },
    });
    assert.equal(pdfSt, 206);
    assert.equal(Buffer.isBuffer(pdfBuf), true);
    assert.equal(pdfBuf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal(pdfBuf.byteLength, 128);
    const alias = pdfHeaders['x-mf-watermark-alias'];
    assert.match(alias, /^MF-[0-9A-F]{8}-[0-9A-F]{6}$/);

    const [range416St] = await postgresEngagements(authPool, {
      route: 'docs/watermark-pdf', method: 'POST', token: owner.token,
      body: { previewToken: pt.previewToken },
      requestUrl: pdfUrl,
      headers: {
        range: 'bytes=9999999-10000000',
        'x-safeexambrowser-configkeyhash': computeSebRequestHash(pdfUrl, sebTestKey),
      },
    });
    assert.equal(range416St, 416);

    // Owner fresh-MFA trace reveal finds the recorded alias; non-owner is denied
    const [revOkSt, revOk] = await postgresEngagements(authPool, {
      route: 'docs/reveal-trace', method: 'POST', token: owner.token,
      body: { projectId, traceAlias: alias },
    });
    assert.equal(revOkSt, 200, JSON.stringify(revOk));
    assert.equal(revOk.matches.length >= 1, true);
    assert.equal(revOk.matches[0].viewerId, owner.accountId);

    const [revDenySt] = await postgresEngagements(authPool, {
      route: 'docs/reveal-trace', method: 'POST', token: cand.token,
      body: { projectId, traceAlias: alias },
    });
    assert.equal(revDenySt, 403);
  } finally {
    if (prevLockKey === undefined) delete process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
    else process.env.MANFUND_LOCKDOWN_CONFIG_KEY = prevLockKey;
  }

  // 0063 B-12: assessments/tasks returns attempts + independent appeal decision works & rejects self/original evaluator
  const [tkSt, tk] = await postgresOpportunities(authPool, {
    route: 'assessments/tasks', method: 'POST', token: owner.token,
    body: { opportunityId: oppId, craftId: 'cinematographer', title: 'Lens test', durationMinutes: 30, paid: false, confidential: false },
  });
  assert.equal(tkSt, 201);
  const [attSt, att] = await postgresOpportunities(authPool, {
    route: 'assessments/attempt', method: 'POST', token: cand.token,
    body: { taskId: tk.id, submissionSummary: 'My lighting breakdown' },
  });
  assert.equal(attSt, 201);
  const [evSt] = await postgresOpportunities(authPool, {
    route: 'assessments/evaluate', method: 'POST', token: owner.token,
    body: { attemptId: att.id, score: 62, notes: 'Good framing' },
  });
  assert.equal(evSt, 200);
  const [tasksListSt, tasksList] = await postgresOpportunities(authPool, {
    route: 'assessments/tasks', method: 'GET', token: owner.token,
  });
  assert.equal(tasksListSt, 200);
  assert.equal(tasksList.attempts.length >= 1, true);

  const [appCreateSt, appeal] = await postgresOpportunities(authPool, {
    route: 'assessments/appeal', method: 'POST', token: cand.token,
    body: { attemptId: att.id, reason: 'Requesting independent second review' },
  });
  assert.equal(appCreateSt, 201);
  const [origDenySt] = await postgresOpportunities(authPool, {
    route: 'assessments/appeal/decide', method: 'POST', token: owner.token,
    body: { appealId: appeal.id, decision: 'UPHELD', note: 'Self attempt' },
  });
  assert.equal(origDenySt, 403);
  const [indepSt, decided] = await postgresOpportunities(authPool, {
    route: 'assessments/appeal/decide', method: 'POST', token: reviewer.token,
    body: { appealId: appeal.id, decision: 'OVERTURNED', note: 'Strong lens rationale' },
  });
  assert.equal(indepSt, 200);
  assert.equal(decided.decision, 'OVERTURNED');

  // Verify SEB strict hash works against computed key
  const seb = buildSebConfig({ startUrl: `https://manfund.in/vault?project=${projectId}&seb=1`, browserExamKeySeed: 'seed-h7' });
  assert.match(computeSebRequestHash('https://manfund.in/vault?project=1', seb.configKey), /^[0-9a-f]{64}$/);
});
