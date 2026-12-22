import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('Phase L3 non-transactional Vault ops: two-person expense approval, anomaly review, zero biometrics, autosave conflict & EPK', async t => {
  const db = await localPostgres(t, { auth: true });
  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());

  const call = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setup = async (sub, email, handle, name) => {
    const reg = await call('auth/register', { issuer: 'https://idp.synthetic.invalid/realms/manfund', audience: 'manfund-web-synthetic', subject: sub, email }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000066', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 27, consents: [{ purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true }, { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true }] }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const owner = await setup('l3-owner', 'o.l3@example.invalid', 'ownerl3', 'Owner L3');
  const appr1 = await setup('l3-appr1', 'a1.l3@example.invalid', 'appr1l3', 'Appr 1');
  const appr2 = await setup('l3-appr2', 'a2.l3@example.invalid', 'appr2l3', 'Appr 2');

  const proj = await call('opportunities/projects', { title: 'Red Horizon', format: 'film', region: 'Chennai', primaryLanguage: 'tamil' }, owner.tok, 201);

  // MF-135 / MF-152 / MF-144: Production lock baseline, lookbook embed, EPK evidence pack
  await call('prodops/baseline', { projectId: proj.id, phase: 'PRODUCTION_LOCKED', label: 'Shoot Lock v1' }, owner.tok, 201);
  await call('prodops/lookbook', { projectId: proj.id, title: 'Mood Reel', embedUrl: 'https://vimeo.com/123456789' }, owner.tok, 201);
  const epk = await call(`prodops/epk?projectId=${proj.id}`, null, owner.tok, 200);
  assert.equal(epk.legalClearanceCertificate, false);
  assert.equal(epk.baselinesCount, 1);
  assert.equal(epk.lookbookCount, 1);

  // MF-138: Autosave optimistic concurrency check
  const d1 = await call('prodops/autosave', { resourceKey: 'script-notes-1', content: { text: 'v1' } }, owner.tok, 200);
  assert.equal(d1.version, 1);
  await call('prodops/autosave', { resourceKey: 'script-notes-1', content: { text: 'stale' }, expectedVersion: 99 }, owner.tok, 409);

  // MF-141 / MF-142 / MF-154: Non-transactional budget + anomaly review flag + two-person approval (NO self-approval, NO payout)
  const line = await call('prodops/budgets', { projectId: proj.id, department: 'CAMERA', category: 'FILTERS', plannedAmount: 1000 }, owner.tok, 201);
  const claim = await call('prodops/expenses', { projectId: proj.id, budgetLineId: line.id, description: 'ND filter set rental', amount: 1500, receiptRef: 'rcpt-001' }, owner.tok, 201);
  assert.equal(claim.anomaly_review_flag, 'REVIEW_REQUIRED_NOT_FRAUD_VERDICT');
  assert.equal(claim.payment_execution_enabled, false);
  await call('prodops/expenses/approve', { claimId: claim.id, stage: 1 }, owner.tok, 403);
  const s1 = await call('prodops/expenses/approve', { claimId: claim.id, stage: 1 }, appr1.tok, 200);
  assert.equal(s1.status, 'FIRST_APPROVED');
  await call('prodops/expenses/approve', { claimId: claim.id, stage: 2 }, appr1.tok, 403);
  const s2 = await call('prodops/expenses/approve', { claimId: claim.id, stage: 2 }, appr2.tok, 200);
  assert.equal(s2.status, 'APPROVED_NO_PAYOUT');
  assert.equal(s2.paymentExecuted, false);

  // MF-146 / ADR-019: Consent-first attendance rejects biometrics & missing consent
  await call('prodops/attendance', { projectId: proj.id, consentOptIn: false }, owner.tok, 400);
  await call('prodops/attendance', { projectId: proj.id, consentOptIn: true, biometricRequested: true }, owner.tok, 403);
  const att = await call('prodops/attendance', { projectId: proj.id, consentOptIn: true, shootDate: '2026-12-22', note: 'Morning call' }, owner.tok, 201);
  assert.equal(att.biometric_collected, false);
});
