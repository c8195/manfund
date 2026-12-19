import { createSessionManager } from './sessions.mjs';
import { createMfaGate } from './totp-mfa.mjs';
import { createStaffAccessPolicy } from './staff-separation.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createAuthHttpHandler } from './auth-http.mjs';

test('local /api/v1/auth/* routes and OpenAPI docs enforce MF-001, MF-003, MF-006, MF-009, MF-010, and MF-163 end-to-end', async t => {
  const mfa = createMfaGate();
  const sessions = createSessionManager({ mfa });
  const staff = createStaffAccessPolicy();
  const server = createServer(createAuthHttpHandler({ sessions, staff }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  // OpenAPI JSON and offline HTML docs served cleanly
  const specRes = await fetch(`${base}/api/v1/auth/openapi.json`);
  assert.equal(specRes.status, 200);
  const spec = await specRes.json();
  assert.ok(spec.paths['/api/v1/auth/register']);

  const docsRes = await fetch(`${base}/api/v1/docs`);
  assert.equal(docsRes.status, 200);
  assert.match(await docsRes.text(), /MAN-FUND Local B03 Auth/);

  // MF-001 register -> verify -> replay fails
  const reg = await (
    await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        issuer: 'https://idp.synthetic.invalid/realms/manfund',
        subject: 'sub-http-1',
        audience: 'manfund-web-synthetic',
        email: 'http@example.invalid',
      }),
    })
  ).json();
  assert.equal(reg.account.status, 'INCOMPLETE_EMAIL_REQUIRED');


  const { accountId } = reg.account;
  const request = (route, body, token) => fetch(base + '/api/v1/auth/' + route, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-account-id': accountId,
      ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const history = 'security-events?accountId=' + accountId;
  assert.equal((await request(history)).status, 401);
  assert.equal((await request('session/signin', { accountId, deviceId: 'fake' })).status, 401);
  const token = reg.session.token;
  const post = (route, data) => request(route, { accountId, ...data }, token);
  assert.equal((await post('email/verify', { token: reg.challenge.token })).status, 200);
  assert.equal((await post('email/verify', { token: reg.challenge.token })).status, 400);
  assert.equal((await post('email/change', { accountId: 'other', newEmail: 'a@example.invalid' })).status, 403);
  assert.equal((await post('session/signin', { deviceId: 'next' })).status, 403);
  for (const purpose of ['STEP_UP', 'REGISTRATION']) {
    const issued = await post('otp/issue', { phone: '+910000000001', purpose });
    assert.equal(issued.status, 201);
    const { code } = await issued.json();
    const verified = await post('otp/verify', { purpose, code });
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).status, purpose === 'REGISTRATION' ? 'CONTACTS_VERIFIED' : 'INCOMPLETE_PHONE_REQUIRED');
  }
  const consents = ['terms_of_service', 'privacy_notice'].map(purpose =>
    ({ purpose, noticeVersion: '2026-12-v1', granted: true }));
  for (const ageYears of [17, 20]) {
    assert.equal((await post('consent', { isAdultConfirmed: true, ageYears, consents })).status, 200);
    if (ageYears < 18) assert.equal((await post('session/signin', { deviceId: 'next' })).status, 403);
  }
  const next = await post('session/signin', { deviceId: 'next' });
  assert.equal(next.status, 201);
  const fresh = (await next.json()).token;
  assert.equal((await request(history, null, token)).status, 401);
  assert.equal((await request(history, null, fresh)).status, 200);
  assert.equal((await request('security-events?accountId=other', null, fresh)).status, 403);
  const caseId = 'case_demo_1';
  const claim = bearer => request('cases/claim', { caseId }, bearer);
  assert.equal((await claim(fresh)).status, 403);
  const officers = ['one', 'two'].map(id => {
    const now = Date.now();
    staff.registerPrincipal({ id, role: 'EVIDENCE_OFFICER' });
    staff.grantCaseAccess({ caseId, officerId: id, purpose: 'high_review', grantedAt: now, expiresAt: now + 60000 });
    const signed = sessions.signIn({ accountId: id, deviceId: 'd' });
    const { assertionId } = mfa.recordProviderAssertion({ accountId: id, sessionId: signed.sessionId,
      issuer: 'https://idp.invalid', subject: id, audience: 'demo', amr: ['totp'], verifiedAt: now, expiresAt: now + 60000 });
    return sessions.elevate({ token: signed.token, assertionId }).token;
  });
  const results = await Promise.all(officers.map(async bearer => (await (await claim(bearer)).json()).status));
  assert.deepEqual(results.sort(), ['ALREADY_CLAIMED', 'CLAIMED']);
  assert.equal((await request('session/revoke', { deviceId: 'next' }, fresh)).status, 200);
  assert.equal((await request(history, null, fresh)).status, 401);
  assert.ok(spec.components.securitySchemes.session);
});
