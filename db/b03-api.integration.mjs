import test from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { read } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

test('AT-B03-PG Nest auth survives restart, isolates accounts and fails closed', async t => {
  const db = await localPostgres(t, { auth: true });
  let app;
  const open = async () => {
    app = await startApi({ port: 0, authPool: db.authPool });
  };
  await open();
  t.after(() => app.close());
  t.after(() => db.pool.end());
  const call = async (path, body, token, expected) => {
    const r = await fetch(await app.getUrl() + '/api/v1/auth/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
      body: body && JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, expected, path + ' ' + (result.error ?? 'unexpected success'));
    return result;
  };
  const register = (subject, status = 201) => call('register', {
    issuer: 'https://idp.synthetic.invalid/realms/manfund', audience: 'manfund-web-synthetic',
    subject, email: subject + '@example.invalid',
  }, null, status);
  const a = await register('first');
  const token = a.session.token;
  await assert.rejects(db.authPool.query('INSERT INTO mf_identity.account(id,email_normalized) VALUES (gen_random_uuid(), $1)', ['blocked@example.invalid']), { code: '42501' });
  assert.equal((await db.authPool.query("SELECT row_security_active('mf_identity.account') AS enabled")).rows[0].enabled, true);
  const history = 'security-events?accountId=' + a.account.accountId;
  await app.close();
  await open();
  const verify = () => call('email/verify', { token: a.challenge.token }, token, 200);
  assert.equal((await verify()).status, 'INCOMPLETE_PHONE_REQUIRED');
  await register('first', 400);
  const b = await register('second');
  await call(history, null, b.session.token, 403);
  await call('email/change', { accountId: a.account.accountId, newEmail: 'other@example.invalid' }, b.session.token, 403);
  await call('cases/claim', { caseId: 12345 }, token, 400);
  await call('cases/claim', { caseId: '' }, token, 400);
  await call('cases/claim', { caseId: 'case_demo_1' }, token, 403);
  await call('email/verify', { token: a.challenge.token }, token, 400);
  const change = await call('email/change', { newEmail: 'new@example.invalid' }, token, 200);
  const consume = async () => (await fetch(await app.getUrl() + '/api/v1/auth/email/verify', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ token: change.challenge.token }),
  })).status;
  assert.deepEqual((await Promise.all([consume(), consume()])).sort(), [200, 400]);
  const purpose = 'REGISTRATION';
  const issue = () => call('otp/issue', { phone: '+910000000001', purpose }, token, 201);
  const first = await issue();
  for (let n = 0; n < 3; n++) {
    await call('otp/verify', { purpose, code: first.code === '000000' ? '111111' : '000000' }, token, 400);
  }
  assert.equal((await call('otp/verify', { purpose, code: first.code }, token, 400)).error, 'RETRY_CAP_EXCEEDED');
  const otp = await issue();
  db.stop();
  const unavailableBody = await call(history, null, token, 503);
  assert.equal(unavailableBody.error, 'AUTH_UNAVAILABLE');
  assert.equal(unavailableBody.code, 'AUTH_UNAVAILABLE');
  assert.equal(unavailableBody.status, 503);
  assert.equal(unavailableBody.type, 'https://manfund.invalid/problems/AUTH_UNAVAILABLE');
  assert.ok(typeof unavailableBody.traceId === 'string' && unavailableBody.traceId.length > 0);
  // Inspect with the offline bootstrap process while no server is running.
  const check = expression => assert.match(db.sql('SELECT (' + expression + ') AS ok;'), /ok = "t"/);
  check('(SELECT count(*)=2 FROM mf_identity.account)');
  check('(SELECT count(*)=2 AND bool_and(octet_length(token_sha256)=32) FROM mf_identity.session)');
  check('(SELECT count(*)=1 FROM mf_identity.phone_challenge WHERE attempts=3)');
  check('(SELECT bool_and(length(phone_sha256)=64 AND octet_length(code_sha256)=32) FROM mf_identity.phone_challenge)');
  db.sql(read('migrations/0006_b03_auth_api.sql'));
  db.sql(`
    INSERT INTO mf_identity.review_case(id,sensitivity,subject_id,trace_id)
      SELECT 'synthetic-review','HIGH',id,'trace' FROM mf_identity.account WHERE email_normalized='new@example.invalid';
    INSERT INTO mf_identity.officer_grant(case_id,account_id,purpose,starts_at,expires_at)
      SELECT 'synthetic-review',id,'high_review',now(),now()+interval '10 minutes'
      FROM mf_identity.account WHERE email_normalized='second@example.invalid';
    INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
      SELECT gen_random_uuid(),account_id,id,issuer,subject,audience,ARRAY['totp'],now(),now()+interval '5 minutes'
      FROM mf_identity.session WHERE subject='second';
  `);
  db.start();
  const claim = () => call('cases/claim', { caseId: 'synthetic-review' }, b.session.token, 200);
  assert.deepEqual((await Promise.all([claim(),claim()])).map(r => r.status).sort(), ['ALREADY_CLAIMED','CLAIMED']);
  assert.equal((await call('otp/verify', { purpose, code: otp.code }, token, 200)).status, 'CONTACTS_VERIFIED');
  const deviceId = 'next';
  await call('session/signin', { deviceId }, token, 403);
  const consents = ['terms_of_service', 'privacy_notice', 'marketing'].map(purpose =>
    ({ purpose, noticeVersion: '2026-12-v1', granted: purpose !== 'marketing' }));
  await call('consent', { consents, ageYears: 21, isAdultConfirmed: true }, token, 200);
  const me = await call('me', null, token, 200);
  assert.equal(me.ageEligible, true);
  assert.equal(me.status, 'CONTACTS_VERIFIED');
  assert.equal(me.sessions.length, 1);
  assert.ok(!JSON.stringify(me).includes('token_sha256'));
  await call('me', null, null, 401);
  await app.close();
  await open();
  const next = await call('session/signin', { deviceId }, token, 201);
  await call(history, null, token, 401);
  const events = await call(history, null, next.token, 200);
  assert.deepEqual(events.events.map(e => e.type), ['identity.linked', 'login.succeeded', 'login.succeeded']);
  await call('session/revoke', { deviceId }, next.token, 200);
  await app.close();
  await open();
  await call(history, null, next.token, 401);
  assert.equal((await db.authPool.query('SELECT * FROM mf_identity.account')).rowCount, 0);
  await assert.rejects(db.pool.query('SELECT * FROM mf_identity.account'), { code: '42501' });
  await assert.rejects(db.authPool.query('DELETE FROM mf_identity.session'), { code: '42501' });
  await assert.rejects(db.authPool.query('SELECT * FROM mf_fixture.sample'), { code: '42501' });
  db.stop();
  check('(SELECT count(*)=3 AND count(*) FILTER (WHERE NOT granted)=1 FROM mf_identity.consent_event)');
  check("(SELECT count(*)=1 FROM mf_identity.security_event WHERE event_type='session.revoked')");
  check("(SELECT count(*)=1 FROM mf_identity.review_case WHERE assigned_officer_id IS NOT NULL)");
  db.sql("UPDATE mf_identity.account SET lifecycle_status='TRUST_SUSPENDED' WHERE email_normalized='second@example.invalid';");
  db.start();
  await call('security-events?accountId=' + b.account.accountId, null, b.session.token, 401);
  db.stop();
  db.sql('ALTER TABLE mf_identity.security_event DISABLE ROW LEVEL SECURITY;');
  db.start();
  await register('unsafe', 503);
});

test('Nest without a PostgreSQL auth pool serves docs but never stores accounts in memory', async t => {
  const app = await startApi({ port: 0 });
  t.after(() => app.close());
  const base = await app.getUrl() + '/api/v1/auth/';
  const spec = await (await fetch(base + 'openapi.json')).json();
  const register = spec.paths['/api/v1/auth/register'].post;
  assert.ok(register.responses['503']);
  const response = await fetch(base + 'register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(register.requestBody.content['application/json'].example),
  });
  assert.equal(response.status, 503);
  assert.match(response.headers.get('content-type') || '', /^application\/problem\+json\b/);
  const noPoolBody = await response.json();
  assert.equal(noPoolBody.error, 'AUTH_UNAVAILABLE');
  assert.equal(noPoolBody.code, 'AUTH_UNAVAILABLE');
  assert.equal(noPoolBody.status, 503);
  assert.equal(noPoolBody.type, 'https://manfund.invalid/problems/AUTH_UNAVAILABLE');
  assert.ok(typeof noPoolBody.traceId === 'string' && noPoolBody.traceId.length > 0);
});

test('local OIDC bridge creates/reuses RLS account strictly with valid bridge secret and issuer', async t => {
  const prevSecret = process.env.OIDC_BRIDGE_SECRET;
  const prevIssuer = process.env.OIDC_ISSUER;
  const prevClient = process.env.OIDC_CLIENT_ID;
  process.env.OIDC_BRIDGE_SECRET = 'test-bridge-secret-123456';
  process.env.OIDC_ISSUER = 'http://127.0.0.1:18080/realms/manfund';
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  t.after(() => {
    if (prevSecret === undefined) delete process.env.OIDC_BRIDGE_SECRET; else process.env.OIDC_BRIDGE_SECRET = prevSecret;
    if (prevIssuer === undefined) delete process.env.OIDC_ISSUER; else process.env.OIDC_ISSUER = prevIssuer;
    if (prevClient === undefined) delete process.env.OIDC_CLIENT_ID; else process.env.OIDC_CLIENT_ID = prevClient;
  });

  const db = await localPostgres(t, { auth: true });
  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());
  const base = await app.getUrl() + '/api/v1/auth/';

  const payload = {
    issuer: 'http://127.0.0.1:18080/realms/manfund',
    audience: 'manfund-web',
    subject: 'kc-sub-google-1',
    email: 'creator.oidc@example.invalid',
    emailVerified: true,
    deviceId: 'google-oidc',
  };

  // Without bridge secret -> MUST fail closed (403)
  const noSecret = await fetch(base + 'oidc/local-login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  assert.equal(noSecret.status, 403);

  // Wrong issuer -> MUST fail closed (400)
  const badIssuer = await fetch(base + 'oidc/local-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': 'test-bridge-secret-123456' },
    body: JSON.stringify({ ...payload, issuer: 'https://evil.invalid' }),
  });
  assert.equal(badIssuer.status, 400);

  // First login -> creates account with verified email (jumps straight to Mobile OTP!)
  const first = await (await fetch(base + 'oidc/local-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': 'test-bridge-secret-123456' },
    body: JSON.stringify(payload),
  })).json();
  assert.equal(first.account.status, 'INCOMPLETE_PHONE_REQUIRED');
  assert.ok(first.session.token);

  // Second login -> reuses exact same accountId
  const second = await (await fetch(base + 'oidc/local-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': 'test-bridge-secret-123456' },
    body: JSON.stringify(payload),
  })).json();
  assert.equal(second.account.accountId, first.account.accountId);

  // Issued session authenticates /api/v1/auth/me under forced RLS
  const meRes = await fetch(base + 'me', { headers: { authorization: 'Bearer ' + second.session.token } });
  assert.equal(meRes.status, 200);
  assert.equal((await meRes.json()).accountId, first.account.accountId);
});
