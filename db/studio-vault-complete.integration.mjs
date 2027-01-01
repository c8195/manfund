import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';
import { buildSebConfig, computeSebRequestHash } from '../packages/engagements/seb-lockdown.mjs';
import { buildWatermarkedPdf } from '../packages/engagements/media-watermark.mjs';

const sha = v => createHash('sha256').update(v).digest();
const makeActor = (opts) => ({
  accountId: randomUUID(),
  sessionId: randomUUID(),
  token: randomBytes(24).toString('base64url'),
  ...opts,
});

function seedActor({ accountId, sessionId, token, email, stageName, handle, mfa = false }) {
  const sub = `sv-${randomUUID().slice(0, 8)}`;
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
      VALUES ('${accountId}', '${stageName}', 'Synthetic complete Studio Vault test');
    ${mfa ? `
      INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessionId}', '${accountId}', '${issuer}', '${sub}', 'manfund-web',
              ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}
  `;
}

test('Complete Studio Vault end-to-end on live PostgreSQL 19 (0065, all 5 choices)', async t => {
  const prevAllowSynthetic = process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW;
  const prevLockdownKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
  process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW = '1';
  t.after(() => {
    if (prevAllowSynthetic === undefined) delete process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW;
    else process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW = prevAllowSynthetic;
    if (prevLockdownKey === undefined) delete process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
    else process.env.MANFUND_LOCKDOWN_CONFIG_KEY = prevLockdownKey;
  });

  const db = await localPostgres(t, { auth: true });
  let api = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => api.close());

  const owner = makeActor({ email: 'sv.owner@example.invalid', stageName: 'Owner SV', handle: 'sv_owner', mfa: true });
  const crew = makeActor({ email: 'sv.crew@example.invalid', stageName: 'Crew SV', handle: 'sv_crew', mfa: true });
  const otherCrew = makeActor({ email: 'sv.other@example.invalid', stageName: 'Other Crew', handle: 'sv_other', mfa: false });
  const revokedCrew = makeActor({ email: 'sv.revoked@example.invalid', stageName: 'Revoked SV', handle: 'sv_revoked', mfa: false });
  const outsider = makeActor({ email: 'sv.out@example.invalid', stageName: 'Out SV', handle: 'sv_outsider', mfa: false });
  const projectId = randomUUID();
  const foreignProjectId = randomUUID();
  const foreignVaultId = randomUUID();
  const foreignFolderId = randomUUID();
  const foreignDocId = randomUUID();
  const vaultId = randomUUID();
  const engActiveId = randomUUID();
  const engOtherId = randomUUID();
  const engRevokedId = randomUUID();
  const offerActiveId = randomUUID();
  const offerOtherId = randomUUID();
  const offerRevokedId = randomUUID();
  const verActiveId = randomUUID();
  const verOtherId = randomUUID();
  const verRevokedId = randomUUID();
  const accActiveId = randomUUID();
  const accOtherId = randomUUID();
  const accRevokedId = randomUUID();
  const oppId = randomUUID();
  const appActiveId = randomUUID();
  const appOtherId = randomUUID();
  const appRevokedId = randomUUID();

  // Real ES256 WebAuthn keypair + server-side challenge for crew attendance assertion test
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const webauthnCredId = `cred-${randomBytes(12).toString('base64url')}`;
  const webauthnChal = randomBytes(24).toString('base64url');
  const webauthnChalHashHex = sha(webauthnChal).toString('hex');
  const rpId = 'vault.example.invalid';
  const origin = 'https://vault.example.invalid';

  await api.close();
  db.stop();
  db.sql(`BEGIN;
    ${[owner, crew, otherCrew, revokedCrew, outsider].map(seedActor).join('\n')}
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES
        ('${projectId}', '${owner.accountId}', 'Neon Monsoon Feature', 'film', 'Hyderabad', 'te', true, true, 'APPROVED'),
        ('${foreignProjectId}', '${outsider.accountId}', 'Foreign Secret Film', 'film', 'Mumbai', 'hi', true, true, 'APPROVED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES
        ('${vaultId}', '${projectId}', '${owner.accountId}', 'READY', true, true),
        ('${foreignVaultId}', '${foreignProjectId}', '${outsider.accountId}', 'READY', true, true);
    INSERT INTO mf_engagements.vault_folder(id, vault_id, project_id, owner_id, name, visibility)
      VALUES ('${foreignFolderId}', '${foreignVaultId}', '${foreignProjectId}', '${outsider.accountId}', 'Foreign Scripts', 'ALL_ACTIVE_MEMBERS');
    INSERT INTO mf_engagements.vault_document(id, vault_id, project_id, folder_id, owner_id, title, doc_kind)
      VALUES ('${foreignDocId}', '${foreignVaultId}', '${foreignProjectId}', '${foreignFolderId}', '${outsider.accountId}', 'Foreign Script', 'SCRIPT');
    INSERT INTO mf_opportunities.opportunity(id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
      VALUES ('${oppId}', '${projectId}', '${owner.accountId}', 'Camera', 'cinematographer', 'Camera Lead', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 5000, 8000, 'DAY', 'PUBLISHED');
    INSERT INTO mf_hiring.application(id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
      VALUES
        ('${appActiveId}', '${oppId}', '${projectId}', '${owner.accountId}', '${crew.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}'),
        ('${appOtherId}', '${oppId}', '${projectId}', '${owner.accountId}', '${otherCrew.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}'),
        ('${appRevokedId}', '${oppId}', '${projectId}', '${owner.accountId}', '${revokedCrew.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${owner.accountId}');
    INSERT INTO mf_engagements.offer(id, application_id, opportunity_id, project_id, owner_id, candidate_id, department, role_title, advertised_pay_status, advertised_currency, advertised_min, advertised_max, advertised_pay_basis, status)
      VALUES
        ('${offerActiveId}', '${appActiveId}', '${oppId}', '${projectId}', '${owner.accountId}', '${crew.accountId}', 'Camera', '1st AC', 'PAID', 'INR', 5000, 8000, 'DAY', 'ACCEPTED'),
        ('${offerOtherId}', '${appOtherId}', '${oppId}', '${projectId}', '${owner.accountId}', '${otherCrew.accountId}', 'Sound', 'Boom Op', 'PAID', 'INR', 5000, 8000, 'DAY', 'ACCEPTED'),
        ('${offerRevokedId}', '${appRevokedId}', '${oppId}', '${projectId}', '${owner.accountId}', '${revokedCrew.accountId}', 'Camera', 'Former Crew', 'PAID', 'INR', 5000, 8000, 'DAY', 'ACCEPTED');
    INSERT INTO mf_engagements.offer_version(id, offer_id, version_number, engagement_type, negotiated_pay_status, negotiated_currency, negotiated_amount, negotiated_pay_basis, duties_summary, terms_text, terms_hash, created_by)
      VALUES
        ('${verActiveId}', '${offerActiveId}', 1, 'CONTRACT', 'PAID', 'INR', 6000, 'DAY', 'Camera unit', 'Synthetic terms active', repeat('a', 64), '${owner.accountId}'),
        ('${verOtherId}', '${offerOtherId}', 1, 'CONTRACT', 'PAID', 'INR', 5500, 'DAY', 'Sound unit', 'Synthetic terms other', repeat('c', 64), '${owner.accountId}'),
        ('${verRevokedId}', '${offerRevokedId}', 1, 'CONTRACT', 'PAID', 'INR', 6000, 'DAY', 'Camera unit', 'Synthetic terms revoked', repeat('b', 64), '${owner.accountId}');
    INSERT INTO mf_engagements.offer_acceptance(id, offer_id, offer_version_id, candidate_id, terms_hash, accepted_offer_version, idempotency_key)
      VALUES
        ('${accActiveId}', '${offerActiveId}', '${verActiveId}', '${crew.accountId}', repeat('a', 64), 1, 'idem-sv-active'),
        ('${accOtherId}', '${offerOtherId}', '${verOtherId}', '${otherCrew.accountId}', repeat('c', 64), 1, 'idem-sv-other'),
        ('${accRevokedId}', '${offerRevokedId}', '${verRevokedId}', '${revokedCrew.accountId}', repeat('b', 64), 1, 'idem-sv-revoked');
    INSERT INTO mf_engagements.engagement(id, offer_acceptance_id, offer_id, application_id, opportunity_id, project_id, vault_id, owner_id, candidate_id, department, role_title, state, current_step, deadline_local, deadline_timezone, deadline_utc, owner_approved_ready_at, member_ready_at)
      VALUES
        ('${engActiveId}', '${accActiveId}', '${offerActiveId}', '${appActiveId}', '${oppId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${crew.accountId}', 'Camera', '1st AC', 'MEMBER_READY', 8, '2028-01-01T18:00', 'Asia/Kolkata', now() + interval '30 days', now(), now()),
        ('${engOtherId}', '${accOtherId}', '${offerOtherId}', '${appOtherId}', '${oppId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${otherCrew.accountId}', 'Sound', 'Boom Op', 'MEMBER_READY', 8, '2028-01-01T18:00', 'Asia/Kolkata', now() + interval '30 days', now(), now()),
        ('${engRevokedId}', '${accRevokedId}', '${offerRevokedId}', '${appRevokedId}', '${oppId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${revokedCrew.accountId}', 'Camera', 'Former Crew', 'ONBOARDING_CLOSED', 4, '2028-01-01T18:00', 'Asia/Kolkata', now() + interval '30 days', NULL, NULL);
    INSERT INTO mf_engagements.project_member_role(id, engagement_id, project_id, vault_id, owner_id, member_id, department, role_title, access_tier, active_scopes, status, authorized_by, authorized_at)
      VALUES
        ('${randomUUID()}', '${engActiveId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${crew.accountId}', 'Camera', '1st AC', 'CONFIDENTIAL', ARRAY['READ_METADATA','REVIEW_ASSETS'], 'ACTIVE', '${owner.accountId}', now()),
        ('${randomUUID()}', '${engOtherId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${otherCrew.accountId}', 'Sound', 'Boom Op', 'ROUTINE', ARRAY['READ_METADATA'], 'ACTIVE', '${owner.accountId}', now()),
        ('${randomUUID()}', '${engRevokedId}', '${projectId}', '${vaultId}', '${owner.accountId}', '${revokedCrew.accountId}', 'Camera', 'Former Crew', 'ROUTINE', ARRAY['READ_METADATA'], 'REVOKED', '${owner.accountId}', now());
    INSERT INTO mf_identity.webauthn_credential(account_id, credential_id, public_key_spki, algorithm, sign_count, label)
      VALUES ('${crew.accountId}', '${webauthnCredId}', $$${pubPem}$$, 'ES256', 1, 'Crew Test Key');
    INSERT INTO mf_identity.passkey_challenge(account_id, purpose, challenge_sha256, rp_id, origin, expires_at)
      VALUES ('${crew.accountId}', 'assert', decode('${webauthnChalHashHex}', 'hex'), '${rpId}', '${origin}', now() + interval '5 minutes');
  COMMIT;`);
  db.start();
  api = await startApi({ port: 0, authPool: db.authPool });
  const base = await api.getUrl();

  const call = async (path, method, token, body, extraHeaders = {}) => {
    const res = await fetch(`${base}/api/v1/${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* xml/binary */ }
    return { status: res.status, json, text, headers: res.headers };
  };

  // 1. Policy, Consent Gate & Outsider denied (including sessions list)
  const outPol = await call(`engagements/vault/policy?projectId=${projectId}`, 'GET', outsider.token);
  assert.equal(outPol.status, 403);
  const outSess = await call(`engagements/vault/sessions?projectId=${projectId}`, 'GET', outsider.token);
  assert.equal(outSess.status, 403);
  const ownerPol = await call(`engagements/vault/policy?projectId=${projectId}`, 'GET', owner.token);
  assert.equal(ownerPol.status, 200, `ownerPol failed: ${ownerPol.status} ${ownerPol.text}`);
  assert.equal(ownerPol.json.consented, false);
  assert.equal(ownerPol.json.viewerHandle, '@sv_owner');

  const consent = await call('engagements/vault/policy/consent', 'POST', crew.token, {
    projectId,
    policyVersion: ownerPol.json.policy.policyVersion,
    dosAndDontsAccepted: true,
    watermarkNoticeAccepted: true,
    noCapturePledge: true,
  });
  assert.equal(consent.status, 200);
  assert.equal(consent.json.consented, true);

  // Crew cannot update owner DLP policy
  const crewDlpDenied = await call('engagements/vault/policy', 'POST', crew.token, { projectId, strictLockdownRequired: false });
  assert.equal(crewDlpDenied.status, 403);

  // 2. Lockdown Sessions: start, heartbeat, list, revoke
  const sess = await call('engagements/vault/sessions/start', 'POST', crew.token, { projectId });
  assert.equal(sess.status, 201);
  assert.equal(sess.json.sessionMode, 'SYNTHETIC_PREVIEW');
  const hb = await call('engagements/vault/sessions/heartbeat', 'POST', crew.token, { sessionId: sess.json.id });
  assert.equal(hb.status, 200);
  assert.equal(hb.json.active, true);
  const rev = await call('engagements/vault/sessions/revoke', 'POST', owner.token, { sessionId: sess.json.id, reason: 'Drill revoke' });
  assert.equal(rev.status, 200);

  // 3. Real SEB config + launch URI + single-use handoff replay rejection
  const handoff = await call('engagements/seb/handoff', 'POST', owner.token, { projectId, purpose: 'VAULT_PREVIEW' });
  assert.equal(handoff.status, 201);
  assert.match(handoff.json.launchUri, /^seb:\/\//);
  const c1 = await call('engagements/seb/handoff/consume', 'POST', owner.token, {
    projectId, handoffToken: handoff.json.handoffToken, configKeyHash: handoff.json.configKey,
  });
  assert.equal(c1.status, 200);
  const c2 = await call('engagements/seb/handoff/consume', 'POST', owner.token, {
    projectId, handoffToken: handoff.json.handoffToken, configKeyHash: handoff.json.configKey,
  });
  assert.equal(c2.status, 403);
  assert.equal(c2.json.reason, 'HANDOFF_REPLAYED');

  // Verify SEB XML contains real Keys.cs keys
  const sebCfg = await call(`engagements/seb/config?projectId=${projectId}`, 'GET', owner.token);
  assert.equal(sebCfg.status, 200);
  assert.match(sebCfg.text, /allowDeveloperConsole/);
  assert.match(sebCfg.text, /clipboardPolicy/);

  // 4. Encrypted Asset Upload (clean PNG) + Watermarked Preview with viewer @handle
  const cleanPng = await sharp({
    create: { width: 200, height: 140, channels: 3, background: { r: 220, g: 225, b: 230 } },
  }).png().toBuffer();
  const upClean = await call('engagements/vault/assets/upload', 'POST', owner.token, {
    projectId,
    filename: 'camera-test.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
  });
  assert.equal(upClean.status, 201);
  assert.equal(upClean.json.quarantined, false);
  assert.equal(upClean.json.exifStripped, true);

  // Cross-project documentId injection rejected
  const crossDoc = await call('engagements/vault/assets/upload', 'POST', owner.token, {
    projectId,
    documentId: foreignDocId,
    filename: 'idor.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
  });
  assert.equal(crossDoc.status, 403);

  const prevCrew = await call('engagements/vault/assets/preview', 'POST', crew.token, { blobId: upClean.json.blobId });
  assert.equal(prevCrew.status, 200);
  assert.equal(prevCrew.json.viewerHandle, '@sv_crew');
  assert.notEqual(prevCrew.json.originalSha256, prevCrew.json.derivativeSha256);

  // Non-owner who has NOT recorded consent cannot preview confidential encrypted assets
  const otherConsentDenied = await call('engagements/vault/assets/preview', 'POST', otherCrew.token, { blobId: upClean.json.blobId });
  assert.equal(otherConsentDenied.status, 403);
  assert.equal(otherConsentDenied.json.error, 'VAULT_CONSENT_REQUIRED');

  // 5. NSFW Upload -> Auto-quarantine + Upload Freeze + Owner Notification + Hidden from Crew + Human Review Release
  const upNsfw = await call('engagements/vault/assets/upload', 'POST', crew.token, {
    projectId,
    filename: 'flagged-frame.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
    syntheticNsfwLabel: 'Porn',
  });
  assert.equal(upNsfw.status, 202);
  assert.equal(upNsfw.json.quarantined, true);
  assert.equal(upNsfw.json.autoSuspended, false);

  // Uploader is now temporarily frozen
  const frozenAttempt = await call('engagements/vault/assets/upload', 'POST', crew.token, {
    projectId,
    filename: 'second.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
  });
  assert.equal(frozenAttempt.status, 403);
  assert.equal(frozenAttempt.json.error, 'UPLOAD_FROZEN_PENDING_REVIEW');

  // Crew cannot preview quarantined asset
  const crewBlocked = await call('engagements/vault/assets/preview', 'POST', crew.token, { blobId: upNsfw.json.blobId });
  assert.equal(crewBlocked.status, 403);

  // Owner sees incident & releases it -> lifts freeze
  const incList = await call(`engagements/vault/nsfw-incidents?projectId=${projectId}`, 'GET', owner.token);
  assert.equal(incList.status, 200);
  assert.equal(incList.json.incidents.length, 1);
  const incDec = await call('engagements/vault/nsfw-incidents/decide', 'POST', owner.token, {
    incidentId: incList.json.incidents[0].id,
    decision: 'RELEASED',
    note: 'False positive film still reviewed by human',
  });
  assert.equal(incDec.status, 200);
  assert.equal(incDec.json.autoSuspended, false);

  // Crew upload freeze lifted
  const afterRelease = await call('engagements/vault/assets/upload', 'POST', crew.token, {
    projectId,
    filename: 'third.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
  });
  assert.equal(afterRelease.status, 201);

  // Confirm Explicit + optional liftFreeze=true keeps file quarantined while unfreezing uploader
  const nsfw2 = await call('engagements/vault/assets/upload', 'POST', otherCrew.token, {
    projectId,
    filename: 'confirmed-explicit.png',
    contentType: 'image/png',
    contentBase64: cleanPng.toString('base64'),
    syntheticNsfwLabel: 'Porn',
  });
  assert.equal(nsfw2.status, 202);
  const confirmKeep = await call('engagements/vault/nsfw-incidents/decide', 'POST', owner.token, {
    incidentId: nsfw2.json.incidentId,
    decision: 'CONFIRMED_EXPLICIT',
    liftFreeze: true,
    note: 'Confirmed explicit; warned crew & lifted temporary freeze',
  });
  assert.equal(confirmKeep.status, 200);
  assert.equal(confirmKeep.json.freezeLifted, true);
  assert.equal(confirmKeep.json.autoSuspended, false);
  const stillQuarantined = await call('engagements/vault/assets/preview', 'POST', otherCrew.token, { blobId: nsfw2.json.blobId });
  assert.equal(stillQuarantined.status, 403);

  // 6. Visual Node Board (Entity Graph hides BUDGET nodes AND BUDGET edges from crew, blocks crew creating BUDGET)
  const crewBudgetDenied = await call('engagements/vault/board/nodes', 'POST', crew.token, {
    projectId, boardMode: 'ENTITY_GRAPH', nodeType: 'BUDGET', label: 'Unauthorized Budget', x: 100, y: 100,
  });
  assert.equal(crewBudgetDenied.status, 403);
  const nProj = await call('engagements/vault/board/nodes', 'POST', owner.token, {
    projectId, boardMode: 'ENTITY_GRAPH', nodeType: 'PROJECT', label: 'Neon Monsoon', x: 80, y: 80,
  });
  const nBud = await call('engagements/vault/board/nodes', 'POST', owner.token, {
    projectId, boardMode: 'ENTITY_GRAPH', nodeType: 'BUDGET', label: 'Camera Budget', x: 320, y: 80,
  });
  const nStory = await call('engagements/vault/board/nodes', 'POST', owner.token, {
    projectId, boardMode: 'STORYBOARD', nodeType: 'SCENE', label: 'Scene 01', x: 100, y: 100,
  });
  assert.equal(nProj.status, 200);
  assert.equal(nBud.status, 200);
  assert.equal(nStory.status, 200);
  const crossModeEdge = await call('engagements/vault/board/edges', 'POST', owner.token, {
    projectId, boardMode: 'ENTITY_GRAPH', sourceNodeId: nProj.json.id, targetNodeId: nStory.json.id, label: 'invalid',
  });
  assert.equal(crossModeEdge.status, 403);
  const edge = await call('engagements/vault/board/edges', 'POST', owner.token, {
    projectId, boardMode: 'ENTITY_GRAPH', sourceNodeId: nProj.json.id, targetNodeId: nBud.json.id, label: 'funds',
  });
  assert.equal(edge.status, 200);
  const crewBoard = await call(`engagements/vault/board?projectId=${projectId}&mode=ENTITY_GRAPH`, 'GET', crew.token);
  assert.equal(crewBoard.status, 200);
  assert.equal(crewBoard.json.nodes.some(n => n.nodeType === 'BUDGET'), false);
  assert.equal(crewBoard.json.edges.length, 0);

  // 7. Project-Type Workflow Template + Loop-back on rejection
  const wfInit = await call('engagements/vault/workflow/init', 'POST', owner.token, {
    projectId, templateType: 'FEATURE_FILM',
  });
  assert.equal(wfInit.status, 201);
  assert.equal(wfInit.json.steps.length, 6);
  const wfRej = await call('engagements/vault/workflow/step', 'POST', owner.token, {
    projectId, stepKey: 'PRE_PROD', status: 'REJECTED', note: 'Script revision required',
  });
  assert.equal(wfRej.status, 200);
  assert.equal(wfRej.json.currentStepKey, 'SCRIPT_LOCK');
  assert.equal(wfRej.json.totalLoops, 1);

  // 8. Upgraded Attendance (zero raw fingerprint, reject spoofed webauthnVerified, verify real ES256 assertion!)
  const fpDenied = await call('prodops/attendance', 'POST', crew.token, {
    projectId, consentOptIn: true, rawFingerprint: 'deadbeef',
  });
  assert.equal(fpDenied.status, 403);
  const spoofDenied = await call('prodops/attendance', 'POST', crew.token, {
    projectId, consentOptIn: true, webauthnVerified: true, webauthnCredentialId: 'fake-cred',
  });
  assert.equal(spoofDenied.status, 403);
  assert.equal(spoofDenied.json.error, 'WEBAUTHN_ASSERTION_REQUIRED');

  const clientDataJson = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: webauthnChal, origin }));
  const authData = Buffer.alloc(37);
  sha(rpId).copy(authData, 0);
  authData[32] = 0x05; // UP + UV
  authData.writeUInt32BE(2, 33); // monotonic signCount > 1
  const sig = sign('sha256', Buffer.concat([authData, sha(clientDataJson)]), privateKey);
  const assertionPayload = {
    challenge: webauthnChal,
    credentialId: webauthnCredId,
    clientDataJSON: clientDataJson.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    signature: sig.toString('base64url'),
  };
  const attOk = await call('prodops/attendance', 'POST', crew.token, {
    projectId, consentOptIn: true, shootDate: '2026-12-29', shiftLabel: 'NIGHT',
    locationNote: 'Studio Stage B', webauthnAssertion: assertionPayload, note: 'Call 19:00',
  });
  assert.equal(attOk.status, 201, `attOk failed: ${attOk.status} ${attOk.text}`);
  assert.equal(attOk.json.biometric_collected, false);
  assert.equal(attOk.json.verification_mode, 'WEBAUTHN');
  assert.equal(attOk.json.webauthn_verified, true);
  // Challenge replay must fail
  const attReplay = await call('prodops/attendance', 'POST', crew.token, {
    projectId, consentOptIn: true, shootDate: '2026-12-29', webauthnAssertion: assertionPayload,
  });
  assert.equal(attReplay.status, 403);
  // Valid opt-in selfie stores SHA-256 only
  const attSelfie = await call('prodops/attendance', 'POST', otherCrew.token, {
    projectId, consentOptIn: true, shootDate: '2026-12-29', selfieOptIn: true,
    selfieContentType: 'image/png', selfieBase64: cleanPng.toString('base64'),
  });
  assert.equal(attSelfie.status, 201);
  assert.equal(attSelfie.json.biometric_collected, false);
  assert.equal(attSelfie.json.verification_mode, 'OPT_IN_SELFIE_RECEIPT');
  assert.match(attSelfie.json.selfie_sha256, /^[a-f0-9]{64}$/);

  // 9. Expense Claim + Real PDF Receipt Upload + EICAR rejection + AuthZ + Admin-Only Watermarked Receipt View
  const pdfBuf = buildWatermarkedPdf({ title: 'Camera Rental Bill', viewerAlias: 'ORIGINAL-BILL' }).bytes;
  const line = await call('prodops/budgets', 'POST', owner.token, {
    projectId, department: 'CAMERA', category: 'LENSES', plannedAmount: 10000,
  });
  const claim = await call('prodops/expenses', 'POST', owner.token, {
    projectId, budgetLineId: line.json.id, description: 'Anamorphic lens rental', amount: 4500, receiptRef: 'pending-upload',
  });
  assert.equal(claim.status, 201);
  // Unrelated crew cannot attach/overwrite receipt on owner's claim
  const otherRcptDenied = await call('prodops/expenses/receipt', 'POST', otherCrew.token, {
    claimId: claim.json.id, contentType: 'application/pdf', contentBase64: pdfBuf.toString('base64'),
  });
  assert.equal(otherRcptDenied.status, 403);
  // EICAR inside receipt PDF rejected
  const eicarPdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
  ]);
  const eicarRcpt = await call('prodops/expenses/receipt', 'POST', owner.token, {
    claimId: claim.json.id, contentType: 'application/pdf', contentBase64: eicarPdf.toString('base64'),
  });
  assert.equal(eicarRcpt.status, 400);
  assert.equal(eicarRcpt.json.error, 'INFECTED_RECEIPT_REJECTED');

  const upRcpt = await call('prodops/expenses/receipt', 'POST', owner.token, {
    claimId: claim.json.id, contentType: 'application/pdf', contentBase64: pdfBuf.toString('base64'),
  });
  assert.equal(upRcpt.status, 200);
  assert.equal(upRcpt.json.payment_execution_enabled, false);
  const crewRcptDenied = await call('prodops/expenses/receipt/view', 'POST', crew.token, { claimId: claim.json.id });
  assert.equal(crewRcptDenied.status, 403);
  const ownerRcptView = await call('prodops/expenses/receipt/view', 'POST', owner.token, { claimId: claim.json.id });
  assert.equal(ownerRcptView.status, 200);
  assert.equal(ownerRcptView.json.paymentExecuted, false);
  const viewPdfText = Buffer.from(ownerRcptView.json.dataUrl.split(',')[1], 'base64').toString('latin1');
  assert.match(viewPdfText, /Camera Rental Bill/);

  // 10. Universal Search (expenses hidden from crew), Analytics & MF-098 Advisory Hiring Summary
  const crewSearch = await call(`engagements/vault/search?projectId=${projectId}&q=lens`, 'GET', crew.token);
  assert.equal(crewSearch.status, 200);
  assert.equal(crewSearch.json.expenses.length, 0);
  const ownerSearch = await call(`engagements/vault/search?projectId=${projectId}&q=lens`, 'GET', owner.token);
  assert.equal(ownerSearch.status, 200);
  assert.equal(ownerSearch.json.expenses.length, 1);

  const analytics = await call(`engagements/vault/analytics?projectId=${projectId}`, 'GET', owner.token);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.json.budget.paymentExecutionEnabled, false);
  assert.equal(analytics.json.grants.active, 0);

  const advisory = await call(`engagements/vault/hiring-advisory?projectId=${projectId}`, 'GET', owner.token);
  assert.equal(advisory.status, 200);
  assert.equal(advisory.json.advisoryOnly, true);
  assert.equal(advisory.json.automatedRejectionAllowed, false);

  // 11. Daily Progress Email Digest (excludes revoked member + deduplicates second call + outbox payload has summary!)
  const d1 = await call('engagements/vault/daily-digest', 'POST', owner.token, { projectId, reportDate: '2026-12-29' });
  assert.equal(d1.status, 200);
  assert.equal(d1.json.enqueuedCount, 3); // owner + crew + otherCrew ONLY (revokedCrew excluded!)
  assert.equal(d1.json.revokedMembersExcluded, true);
  assert.equal(d1.json.privateNotesIncluded, false);

  const d2 = await call('engagements/vault/daily-digest', 'POST', owner.token, { projectId, reportDate: '2026-12-29' });
  assert.equal(d2.status, 200);
  assert.equal(d2.json.enqueuedCount, 0); // deduplicated!

  // Verify outbox payloads for BOTH VAULT_SECURITY & VaultDailyDigest.v1 carry real subject & summary
  await api.close();
  db.stop();
  const outboxDump = db.sql(`SELECT event_type, payload->>'subject' AS subj, payload->>'summary' AS summ FROM mf_platform.outbox_event WHERE event_type IN ('VAULT_SECURITY', 'VaultDailyDigest.v1');`);
  assert.match(outboxDump, /Explicit upload quarantined/);
  assert.match(outboxDump, /Tasks Completed:/);
  db.start();
  api = await startApi({ port: 0, authPool: db.authPool });

  // Suppress unused warning for buildSebConfig/computeSebRequestHash sanity check
  const sampleSeb = buildSebConfig({ startUrl: 'https://vault.example.invalid/vault' });
  assert.match(computeSebRequestHash('https://vault.example.invalid/vault', sampleSeb.configKey), /^[a-f0-9]{64}$/);
});
