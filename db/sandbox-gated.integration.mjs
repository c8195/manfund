import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { localPostgres } from './local-postgres.mjs';
import { postgresSandbox } from '../packages/sandbox/postgres-sandbox.mjs';

test('0053 local sandbox gated features: all 6 domains, RLS isolation, and production guards intact', async (t) => {
  const { authPool, sql, start, stop } = await localPostgres(t, { auth: true });

  const acctA = randomUUID();
  const acctB = randomUUID();
  const tokA = 'sbx_a_' + randomUUID().replace(/-/g, '');
  const tokB = 'sbx_b_' + randomUUID().replace(/-/g, '');
  const hashA = createHash('sha256').update(tokA).digest('hex');
  const hashB = createHash('sha256').update(tokB).digest('hex');

  const issuer = 'https://idp.example.invalid/realms/manfund';
  const audience = 'manfund-web';
  stop();
  sql(`BEGIN;
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible)
    VALUES
      ('${acctA}', 'sbx.a@example.invalid', now(), now(), true),
      ('${acctB}', 'sbx.b@example.invalid', now(), now(), true);
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
    VALUES
      ('${issuer}', 'sbx-sub-a', '${acctA}', '${audience}', now() + interval '2 hours'),
      ('${issuer}', 'sbx-sub-b', '${acctB}', '${audience}', now() + interval '2 hours');
    INSERT INTO mf_identity.session(id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES
      ('${randomUUID()}', '${acctA}', 'dev-sbx-a', 1, decode('${hashA}', 'hex'), '${issuer}', 'sbx-sub-a', '${audience}', now() + interval '2 hours'),
      ('${randomUUID()}', '${acctB}', 'dev-sbx-b', 1, decode('${hashB}', 'hex'), '${issuer}', 'sbx-sub-b', '${audience}', now() + interval '2 hours');
    COMMIT;`);
  start();

  // Unauthenticated rejected
  const [unauthStatus] = await postgresSandbox(authPool, { route: 'overview', method: 'GET', token: undefined });
  assert.equal(unauthStatus, 401);

  // 1. ADR-012 Escrow + RLS isolation
  const [escStatus, escBody] = await postgresSandbox(authPool, {
    route: 'adr012/escrow/hold', method: 'POST', token: tokA,
    body: { title: 'Camera Rental Deposit', counterpartyLabel: 'HydCine Rentals', currency: 'INR', amountMinor: 250000 },
  });
  assert.equal(escStatus, 201, JSON.stringify(escBody));
  assert.equal(escBody.sandbox, true);
  assert.equal(escBody.item.status, 'HELD');

  // Account B cannot transition or see Account A's escrow
  const [escBStatus] = await postgresSandbox(authPool, {
    route: 'adr012/escrow/transition', method: 'POST', token: tokB,
    body: { id: escBody.item.id, status: 'RELEASED' },
  });
  assert.equal(escBStatus, 409);
  const [, ovB] = await postgresSandbox(authPool, { route: 'overview', method: 'GET', token: tokB });
  assert.equal(ovB.adr012.escrows.length, 0);

  // Account A releases escrow
  const [relStatus, relBody] = await postgresSandbox(authPool, {
    route: 'adr012/escrow/transition', method: 'POST', token: tokA,
    body: { id: escBody.item.id, status: 'RELEASED' },
  });
  assert.equal(relStatus, 200);
  assert.equal(relBody.item.status, 'RELEASED');

  // ADR-012 Tickets, Invoices, Sponsors, Investments
  const [tkStatus, tkBody] = await postgresSandbox(authPool, {
    route: 'adr012/tickets/purchase', method: 'POST', token: tokA,
    body: { eventTitle: 'Short Film Premiere', quantity: 2, unitPriceMinor: 49900, currency: 'INR' },
  });
  assert.equal(tkStatus, 201);
  const [rfStatus] = await postgresSandbox(authPool, {
    route: 'adr012/tickets/refund', method: 'POST', token: tokA,
    body: { id: tkBody.item.id },
  });
  assert.equal(rfStatus, 200);

  const [invStatus, invBody] = await postgresSandbox(authPool, {
    route: 'adr012/invoices/create', method: 'POST', token: tokA,
    body: { vendorName: 'Grip Co', subtotalMinor: 100000, gstRatePct: 18, currency: 'INR' },
  });
  assert.equal(invStatus, 201);
  assert.equal(Number(invBody.item.total_minor), 118000);
  const [payStatus] = await postgresSandbox(authPool, {
    route: 'adr012/invoices/pay', method: 'POST', token: tokA,
    body: { id: invBody.item.id },
  });
  assert.equal(payStatus, 200);

  const [spStatus] = await postgresSandbox(authPool, {
    route: 'adr012/sponsors/create', method: 'POST', token: tokA,
    body: { sponsorName: 'StudioGear', campaignTitle: 'Indie Lens Spotlight', budgetMinor: 500000, currency: 'INR' },
  });
  assert.equal(spStatus, 201);

  const [wfStatus, wfBody] = await postgresSandbox(authPool, {
    route: 'adr012/investments/create', method: 'POST', token: tokA,
    body: { projectTitle: 'Monsoon Noir', investorLabel: 'Angel A', principalMinor: 100000, preferredReturnPct: 15, projectedRevenueMinor: 140000, acknowledgedRisks: true },
  });
  assert.equal(wfStatus, 201);
  assert.equal(wfBody.item.eligibility_status, 'MOCK_ELIGIBLE');
  assert.equal(wfBody.waterfall.preferredTargetMinor, 115000);

  // 2. ADR-019 Attendance (QR + opt-in required for mock biometric)
  const [bioFail] = await postgresSandbox(authPool, {
    route: 'adr019/attendance/issue', method: 'POST', token: tokA,
    body: { productionTitle: 'Day 1 Shoot', attendeeLabel: 'Gaffer', checkInMethod: 'MOCK_BIOMETRIC_TOKEN', biometricOptIn: false },
  });
  assert.equal(bioFail, 400);
  const [attOk, attBody] = await postgresSandbox(authPool, {
    route: 'adr019/attendance/issue', method: 'POST', token: tokA,
    body: { productionTitle: 'Day 1 Shoot', attendeeLabel: 'Gaffer', checkInMethod: 'MOCK_BIOMETRIC_TOKEN', biometricOptIn: true },
  });
  assert.equal(attOk, 201);
  assert.match(attBody.item.mock_biometric_sha256, /^[a-f0-9]{64}$/);
  const [ciOk] = await postgresSandbox(authPool, {
    route: 'adr019/attendance/checkin', method: 'POST', token: tokA,
    body: { id: attBody.item.id, action: 'CHECKED_IN' },
  });
  assert.equal(ciOk, 200);

  // 3. ADR-020 Video preview & mock HLS transcode
  const [vidOk, vidBody] = await postgresSandbox(authPool, {
    route: 'adr020/videos/create', method: 'POST', token: tokA,
    body: { title: 'Teaser Cut', durationSeconds: 24, sizeBytes: 2048000, resolution: '720p' },
  });
  assert.equal(vidOk, 201);
  const [, tr1] = await postgresSandbox(authPool, { route: 'adr020/videos/transcode', method: 'POST', token: tokA, body: { id: vidBody.item.id } });
  assert.equal(tr1.item.transcode_status, 'TRANSCODING');
  const [, tr2] = await postgresSandbox(authPool, { route: 'adr020/videos/transcode', method: 'POST', token: tokA, body: { id: vidBody.item.id } });
  assert.equal(tr2.item.transcode_status, 'READY');
  assert.match(tr2.item.hls_manifest, /^#EXTM3U/);

  // 4. Federation simulator + R06 Tombstone withdrawal + FASP
  const [fedOk, fedBody] = await postgresSandbox(authPool, {
    route: 'federation/activity/publish', method: 'POST', token: tokA,
    body: { direction: 'OUTBOX', activityType: 'Note', summary: 'Local preview update' },
  });
  assert.equal(fedOk, 201);
  const [wdOk, wdBody] = await postgresSandbox(authPool, {
    route: 'federation/activity/withdraw', method: 'POST', token: tokA,
    body: { id: fedBody.item.id },
  });
  assert.equal(wdOk, 200);
  assert.equal(wdBody.item.activity_type, 'Tombstone');
  const [faspOk] = await postgresSandbox(authPool, {
    route: 'federation/fasp/register', method: 'POST', token: tokA,
    body: { providerName: 'LocalMockFASP', baseUrl: 'https://fasp-mock.manfund.invalid' },
  });
  assert.equal(faspOk, 201);

  // 5. MF-069..MF-077 / MF-099 Mock catalog + takedown
  const [catOk, catBody] = await postgresSandbox(authPool, {
    route: 'catalog/ingest', method: 'POST', token: tokA,
    body: { sourceKey: 'TMDB_CATALOG', title: 'Mock Feature Film', releaseDate: '2027-01-15' },
  });
  assert.equal(catOk, 201);
  // Active catalog readable by B
  const [, ovB2] = await postgresSandbox(authPool, { route: 'overview', method: 'GET', token: tokB });
  assert.equal(ovB2.catalog.items.length, 1);
  const [tdOk, tdBody] = await postgresSandbox(authPool, {
    route: 'catalog/takedown', method: 'POST', token: tokA,
    body: { id: catBody.item.id, reason: 'Attribution correction test' },
  });
  assert.equal(tdOk, 200);
  assert.equal(tdBody.item.status, 'TAKEN_DOWN');

  // 6. B09 Pilot enrollment toggle (closed by default -> 409 -> open -> approve)
  const [reqOk, reqBody] = await postgresSandbox(authPool, {
    route: 'pilot/requests/create', method: 'POST', token: tokA,
    body: { applicantLabel: 'Synthetic Crew Member', craftRole: 'Editor', city: 'Hyderabad' },
  });
  assert.equal(reqOk, 201);
  const [closedDec] = await postgresSandbox(authPool, {
    route: 'pilot/requests/decide', method: 'POST', token: tokA,
    body: { id: reqBody.item.id, status: 'APPROVED' },
  });
  assert.equal(closedDec, 409);
  const [openCfg] = await postgresSandbox(authPool, {
    route: 'pilot/config', method: 'POST', token: tokA,
    body: { killSwitchActive: false, enrollmentOpen: true, cohortCap: 25 },
  });
  assert.equal(openCfg, 200);
  const [openDec, openDecBody] = await postgresSandbox(authPool, {
    route: 'pilot/requests/decide', method: 'POST', token: tokA,
    body: { id: reqBody.item.id, status: 'APPROVED' },
  });
  assert.equal(openDec, 200);
  assert.equal(openDecBody.item.status, 'APPROVED');

  // Verify production closed gates remain untouched
  stop();
  assert.match(sql("SELECT bool_and(NOT enabled) AS ok FROM mf_platform.federation_gate;"), /ok = "t"/);
  assert.match(sql("SELECT bool_and(NOT enabled) AS ok FROM mf_events.licensed_source_gate;"), /ok = "t"/);
  assert.match(sql("SELECT coalesce(bool_and(NOT ticket_price_enabled), true) AS ok FROM mf_events.community_event;"), /ok = "t"/);
});
