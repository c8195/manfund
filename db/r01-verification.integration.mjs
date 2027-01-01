import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import net from 'node:net';
import { join as joinPath } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { createCluster } from './disposable.mjs';
import { bootstrapStagingDatabase } from './staging/bootstrap.mjs';
import { postgresAuth } from '../packages/identity/postgres-auth.mjs';
import { createAuthHttpHandler } from '../packages/identity/auth-http.mjs';

async function stagingPostgres(t, { database = 'manfund_staging', environment = 'staging' } = {}) {
  const { data, run, sql } = createCluster(t);
  sql(`CREATE DATABASE ${database};`, { db: 'postgres' });
  sql(
    `DO $b$ BEGIN FOR attempt IN 1..16384 LOOP CREATE TEMP SEQUENCE oid_probe; IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF; DROP SEQUENCE pg_temp.oid_probe; END LOOP; END $b$;`,
    { db: database },
  );
  writeFileSync(joinPath(data, 'pg_hba.conf'), 'host all all 127.0.0.1/32 trust\n');
  const reservation = net.createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolveClose => reservation.close(resolveClose));
  const start = () => run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', joinPath(data, '..', 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
  start();
  const adminPool = new Pool({ host: '127.0.0.1', port, database, user: 'mf_bootstrap', ssl: false, max: 2 });
  adminPool.on('error', () => {});
  const adminClient = await adminPool.connect();
  try {
    await bootstrapStagingDatabase({ client: adminClient, environment });
  } finally {
    adminClient.release();
  }
  const authPool = new Pool({ host: '127.0.0.1', port, database, user: 'mf_auth', ssl: false, max: 4 });
  authPool.on('error', () => {});
  t.after(async () => {
    await authPool.end();
    await adminPool.end();
  });
  return { authPool, adminQuery: (text, values) => adminPool.query(text, values) };
}

const RELEASE_ENV_KEYS = ['NODE_ENV', 'MANFUND_MODE', 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_BRIDGE_SECRET'];

function withReleaseEnv(overrides, fn) {
  const saved = {};
  for (const k of RELEASE_ENV_KEYS) saved[k] = process.env[k];
  Object.assign(process.env, {
    NODE_ENV: 'production',
    MANFUND_MODE: 'staging',
    OIDC_ISSUER: 'https://auth.staging.example.invalid/realms/manfund',
    OIDC_CLIENT_ID: 'manfund-web',
    OIDC_BRIDGE_SECRET: 's'.repeat(40),
    ...overrides,
  });
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of RELEASE_ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
}

test('R01: release-mode contact verification fails closed without delivery adapter and works end-to-end with injected adapter', async (t) => {
  const { authPool, adminQuery } = await stagingPostgres(t);

  const issuer = 'https://auth.staging.example.invalid/realms/manfund';
  const audience = 'manfund-web';
  const bridgeSecret = 's'.repeat(40);

  await withReleaseEnv({}, async () => {
    // 1. Fresh provider identity with verified ordinary email -> lands at NEEDS_PHONE_OTP
    const [loginSt, loginBody] = await postgresAuth(authPool, {
      route: 'oidc/local-login',
      bridgeSecretHeader: bridgeSecret,
      body: {
        issuer,
        subject: 'r01-release-user-1',
        audience,
        email: 'creator.real@studio.in',
        emailVerified: true,
        subjectExpiresAt: Date.now() + 3600_000,
      },
    });
    assert.equal(loginSt, 200);
    assert.equal(loginBody.account.stage, 'NEEDS_PHONE_OTP');
    const tok = loginBody.session.token;

    // 2. Unconfigured delivery adapter in release mode -> FAIL CLOSED 503 VERIFICATION_UNAVAILABLE
    //    Zero simulated code returned, zero stage advance, email unchanged!
    const [noOtpSt, noOtpBody] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: tok,
      body: { phone: '+919876543210', purpose: 'REGISTRATION' },
    });
    assert.equal(noOtpSt, 503, 'release otp/issue without adapter must return 503');
    assert.equal(noOtpBody.error, 'VERIFICATION_UNAVAILABLE');
    assert.equal(noOtpBody.code, undefined, 'must never return simulated OTP code');

    const [noEmailSt, noEmailBody] = await postgresAuth(authPool, {
      route: 'email/change',
      token: tok,
      body: { newEmail: 'second.real@studio.in' },
    });
    assert.equal(noEmailSt, 503, 'release email/change without adapter must return 503');
    assert.equal(noEmailBody.error, 'VERIFICATION_UNAVAILABLE');
    assert.equal(noEmailBody.challenge, undefined, 'must never return simulated email token');

    // Confirm account email/stage did NOT mutate
    const [meSt, meBody] = await postgresAuth(authPool, { route: 'me', token: tok, body: {} });
    assert.equal(meSt, 200);
    assert.equal(meBody.email, 'creator.real@studio.in');
    assert.equal(meBody.stage, 'NEEDS_PHONE_OTP');
    assert.equal(meBody.phoneVerifiedAt, null);

    // 3. Injected delivery adapter captures deliveries independently of HTTP responses
    const sentEmails = [];
    const sentOtps = [];
    const adapter = {
      sendEmailChallenge: async (msg) => {
        sentEmails.push(msg);
        return { accepted: true, providerRef: `em-${sentEmails.length}` };
      },
      sendPhoneOtp: async (msg) => {
        sentOtps.push(msg);
        return { accepted: true, providerRef: `sms-${sentOtps.length}` };
      },
    };

    // 3a. Ordinary email change + resend invalidates previous token
    const [em1St, em1Body] = await postgresAuth(authPool, {
      route: 'email/change',
      token: tok,
      body: { newEmail: 'updated.real@studio.in' },
    }, { deliveryAdapter: adapter });
    assert.equal(em1St, 200);
    assert.equal(em1Body.email, 'updated.real@studio.in');
    assert.equal(em1Body.challenge.token, undefined, 'must NOT leak raw email token in HTTP response');
    assert.ok(em1Body.challenge.challengeId);
    assert.equal(em1Body.challenge.delivery, 'SENT');
    assert.equal(sentEmails.length, 1);

    const [em2St] = await postgresAuth(authPool, {
      route: 'email/change',
      token: tok,
      body: { newEmail: 'updated.real@studio.in' },
    }, { deliveryAdapter: adapter });
    assert.equal(em2St, 200);
    assert.equal(sentEmails.length, 2);

    // Old token must fail
    const [oldEmSt] = await postgresAuth(authPool, {
      route: 'email/verify',
      token: tok,
      body: { token: sentEmails[0].token },
    }, { deliveryAdapter: adapter });
    assert.equal(oldEmSt, 400);

    // Latest token verifies email
    const [okEmSt, okEmBody] = await postgresAuth(authPool, {
      route: 'email/verify',
      token: tok,
      body: { token: sentEmails[1].token },
    }, { deliveryAdapter: adapter });
    assert.equal(okEmSt, 200);
    assert.ok(okEmBody.emailVerifiedAt);

    // 3b. Ordinary E.164 phone OTP issue -> adapter delivery fails -> rolls back & returns 503
    const failAdapter = {
      sendPhoneOtp: async () => ({ accepted: false }),
    };
    const [failSt, failBody] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: tok,
      body: { phone: '+919876543210', purpose: 'REGISTRATION' },
    }, { deliveryAdapter: failAdapter });
    assert.equal(failSt, 503);
    assert.equal(failBody.error, 'VERIFICATION_UNAVAILABLE');

    // 3c. Working adapter issues OTP without returning code in HTTP response
    const [otp1St, otp1Body] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: tok,
      body: { phone: '+919876543210', purpose: 'REGISTRATION' },
    }, { deliveryAdapter: adapter });
    assert.equal(otp1St, 201);
    assert.equal(otp1Body.code, undefined, 'must NOT leak raw OTP code in HTTP response');
    assert.ok(otp1Body.challengeId);
    assert.equal(otp1Body.delivery, 'SENT');
    assert.equal(sentOtps.length, 1);

    // 3d. Resend invalidates previous OTP
    const [otp2St] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: tok,
      body: { phone: '+919876543211', purpose: 'REGISTRATION' },
    }, { deliveryAdapter: adapter });
    assert.equal(otp2St, 201);
    assert.equal(sentOtps.length, 2);

    const [oldOtpSt] = await postgresAuth(authPool, {
      route: 'otp/verify',
      token: tok,
      body: { phone: '+919876543210', purpose: 'REGISTRATION', code: sentOtps[0].code },
    }, { deliveryAdapter: adapter });
    assert.equal(oldOtpSt, 400);

    // 3e. Wrong attempts cap at 3
    for (let i = 0; i < 3; i += 1) {
      const [badSt, badBody] = await postgresAuth(authPool, {
        route: 'otp/verify',
        token: tok,
        body: { phone: '+919876543211', purpose: 'REGISTRATION', code: '000000' === sentOtps[1].code ? '999999' : '000000' },
      }, { deliveryAdapter: adapter });
      assert.equal(badSt, 400);
      if (i === 2) assert.equal(badBody.error, 'RETRY_CAP_EXCEEDED');
    }

    // 3f. Issue fresh OTP, simulate two concurrent tabs racing to verify same OTP
    const [otp3St] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: tok,
      body: { phone: '+919876543211', purpose: 'REGISTRATION' },
    }, { deliveryAdapter: adapter });
    assert.equal(otp3St, 201);
    const activeOtp = sentOtps[2].code;

    const [tabA, tabB] = await Promise.all([
      postgresAuth(authPool, {
        route: 'otp/verify',
        token: tok,
        body: { phone: '+919876543211', purpose: 'REGISTRATION', code: activeOtp },
      }, { deliveryAdapter: adapter }),
      postgresAuth(authPool, {
        route: 'otp/verify',
        token: tok,
        body: { phone: '+919876543211', purpose: 'REGISTRATION', code: activeOtp },
      }, { deliveryAdapter: adapter }),
    ]);
    const statuses = [tabA[0], tabB[0]].sort();
    assert.deepEqual(statuses, [200, 400], 'exactly one tab may consume the OTP challenge');

    // 3g. Returning verified user logs in again -> phoneVerifiedAt preserved, does NOT regress to NEEDS_PHONE_OTP
    const [reLoginSt, reLoginBody] = await postgresAuth(authPool, {
      route: 'oidc/local-login',
      bridgeSecretHeader: bridgeSecret,
      body: {
        issuer,
        subject: 'r01-release-user-1',
        audience,
        email: 'updated.real@studio.in',
        emailVerified: true,
        subjectExpiresAt: Date.now() + 3600_000,
      },
    }, { deliveryAdapter: adapter });
    assert.equal(reLoginSt, 200);
    assert.ok(reLoginBody.account.phoneVerifiedAt);
    assert.equal(reLoginBody.account.stage, 'NEEDS_CONSENT');

    // 4. Adapter throwing mid-transaction rolls back email_normalized and preserves emailVerifiedAt
    const throwAdapter = {
      sendEmailChallenge: async () => { throw new Error('SMTP_NETWORK_DROP'); },
      sendPhoneOtp: async () => { throw new Error('SMS_NETWORK_DROP'); },
    };
    const [throwEmailSt, throwEmailBody] = await postgresAuth(authPool, {
      route: 'email/change',
      token: reLoginBody.session.token,
      body: { newEmail: 'should.rollback@studio.in' },
    }, { deliveryAdapter: throwAdapter });
    assert.equal(throwEmailSt, 503);
    assert.equal(throwEmailBody.error, 'VERIFICATION_UNAVAILABLE');
    const [, afterThrowMe] = await postgresAuth(authPool, { route: 'me', token: reLoginBody.session.token, body: {} });
    assert.equal(afterThrowMe.email, 'updated.real@studio.in', 'throwing sendEmailChallenge must roll back email change');
    assert.ok(afterThrowMe.emailVerifiedAt, 'throwing sendEmailChallenge must preserve emailVerifiedAt');

    const [throwOtpSt, throwOtpBody] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: reLoginBody.session.token,
      body: { phone: '+919876543212', purpose: 'STEP_UP' },
    }, { deliveryAdapter: throwAdapter });
    assert.equal(throwOtpSt, 503);
    assert.equal(throwOtpBody.error, 'VERIFICATION_UNAVAILABLE');

    // 5. Expired email challenge & expired phone OTP challenge are rejected
    const [expEmSt] = await postgresAuth(authPool, {
      route: 'email/change',
      token: reLoginBody.session.token,
      body: { newEmail: 'expiry.check@studio.in' },
    }, { deliveryAdapter: adapter });
    assert.equal(expEmSt, 200);
    const expEmailMsg = sentEmails[sentEmails.length - 1];
    await adminQuery(
      "UPDATE mf_identity.email_challenge SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1",
      [expEmailMsg.challengeId],
    );
    const [expEmVerifySt, expEmVerifyBody] = await postgresAuth(authPool, {
      route: 'email/verify',
      token: reLoginBody.session.token,
      body: { token: expEmailMsg.token },
    }, { deliveryAdapter: adapter });
    assert.equal(expEmVerifySt, 400);
    assert.equal(expEmVerifyBody.error, 'INVALID_CHALLENGE');

    // Restore verified email for subsequent checks
    const [restEmSt] = await postgresAuth(authPool, {
      route: 'email/change',
      token: reLoginBody.session.token,
      body: { newEmail: 'ready.real@studio.in' },
    }, { deliveryAdapter: adapter });
    assert.equal(restEmSt, 200);
    const [restVerifySt] = await postgresAuth(authPool, {
      route: 'email/verify',
      token: reLoginBody.session.token,
      body: { token: sentEmails[sentEmails.length - 1].token },
    }, { deliveryAdapter: adapter });
    assert.equal(restVerifySt, 200);

    const [expOtpIssueSt] = await postgresAuth(authPool, {
      route: 'otp/issue',
      token: reLoginBody.session.token,
      body: { phone: '+919876543213', purpose: 'STEP_UP' },
    }, { deliveryAdapter: adapter });
    assert.equal(expOtpIssueSt, 201);
    const expOtpMsg = sentOtps[sentOtps.length - 1];
    await adminQuery(
      "UPDATE mf_identity.phone_challenge SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1",
      [expOtpMsg.challengeId],
    );
    const [expOtpVerifySt, expOtpVerifyBody] = await postgresAuth(authPool, {
      route: 'otp/verify',
      token: reLoginBody.session.token,
      body: { phone: '+919876543213', purpose: 'STEP_UP', code: expOtpMsg.code },
    }, { deliveryAdapter: adapter });
    assert.equal(expOtpVerifySt, 400);
    assert.equal(expOtpVerifyBody.error, 'INVALID_CHALLENGE');

    // 6. Returning READY user (consent + handle + profile) stays READY without replaying onboarding
    const [consentSt] = await postgresAuth(authPool, {
      route: 'consent',
      token: reLoginBody.session.token,
      body: {
        isAdultConfirmed: true,
        ageYears: 30,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      },
    }, { deliveryAdapter: adapter });
    assert.equal(consentSt, 200);
    const acctId = reLoginBody.account.accountId;
    await adminQuery(
      'INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ($1, $2)',
      [acctId, 'r01readyuser'],
    );
    await adminQuery(
      'INSERT INTO mf_profile.person_profile(account_id, stage_name, bio) VALUES ($1, $2, $3)',
      [acctId, 'R01 Ready Creator', 'Verified R01 ready user'],
    );
    const [readyLoginSt, readyLoginBody] = await postgresAuth(authPool, {
      route: 'oidc/local-login',
      bridgeSecretHeader: bridgeSecret,
      body: {
        issuer,
        subject: 'r01-release-user-1',
        audience,
        email: 'ready.real@studio.in',
        emailVerified: true,
        subjectExpiresAt: Date.now() + 3600_000,
      },
    }, { deliveryAdapter: adapter });
    assert.equal(readyLoginSt, 200);
    assert.equal(readyLoginBody.account.stage, 'READY', 'returning READY user must NOT replay onboarding');
    assert.equal(readyLoginBody.account.hasHandle, true);
    assert.equal(readyLoginBody.account.hasProfile, true);

    // 7. HTTP boundary check via createAuthHttpHandler (without vs with deliveryAdapter)
    const noAdapterHandler = createAuthHttpHandler({ authPool });
    const withAdapterHandler = createAuthHttpHandler({ authPool, deliveryAdapter: adapter });
    const srvNo = createServer(noAdapterHandler).listen(0, '127.0.0.1');
    const srvYes = createServer(withAdapterHandler).listen(0, '127.0.0.1');
    await Promise.all([once(srvNo, 'listening'), once(srvYes, 'listening')]);
    try {
      const noUrl = `http://127.0.0.1:${srvNo.address().port}`;
      const yesUrl = `http://127.0.0.1:${srvYes.address().port}`;
      const authHdr = { authorization: `Bearer ${readyLoginBody.session.token}`, 'content-type': 'application/json' };

      const httpNoRes = await fetch(`${noUrl}/api/v1/auth/otp/issue`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ phone: '+919876543214', purpose: 'STEP_UP' }),
      });
      assert.equal(httpNoRes.status, 503);
      const httpNoBody = await httpNoRes.json();
      assert.equal(httpNoBody.error, 'VERIFICATION_UNAVAILABLE');
      // ProblemDetails carries the error identifier in `code`; ensure no 6-digit OTP code is ever emitted.
      assert.equal(httpNoBody.code, 'VERIFICATION_UNAVAILABLE');
      assert.doesNotMatch(JSON.stringify(httpNoBody), /"[0-9]{6}"/);

      const httpEmailNoRes = await fetch(`${noUrl}/api/v1/auth/email/change`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ newEmail: 'no.adapter@studio.in' }),
      });
      assert.equal(httpEmailNoRes.status, 503);

      const sentBefore = sentOtps.length;
      const httpYesRes = await fetch(`${yesUrl}/api/v1/auth/otp/issue`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ phone: '+919876543214', purpose: 'STEP_UP' }),
      });
      assert.equal(httpYesRes.status, 201);
      const httpYesBody = await httpYesRes.json();
      assert.equal(httpYesBody.code, undefined);
      assert.equal(httpYesBody.delivery, 'SENT');
      assert.equal(sentOtps.length, sentBefore + 1);

      const httpVerifyRes = await fetch(`${yesUrl}/api/v1/auth/otp/verify`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ phone: '+919876543214', purpose: 'STEP_UP', code: sentOtps[sentOtps.length - 1].code }),
      });
      assert.equal(httpVerifyRes.status, 200);
      const httpVerifyBody = await httpVerifyRes.json();
      assert.equal(httpVerifyBody.verified, true);
    } finally {
      await Promise.all([
        new Promise((r) => srvNo.close(r)),
        new Promise((r) => srvYes.close(r)),
      ]);
    }
  });

  // 8. Staging DB guard: even if env flips to local-synthetic, manfund_staging MUST fail closed (503 AUTH_UNAVAILABLE)
  await withReleaseEnv({ NODE_ENV: 'test', MANFUND_MODE: 'local-synthetic' }, async () => {
    const [mismatchSt, mismatchBody] = await postgresAuth(authPool, {
      route: 'oidc/local-login',
      bridgeSecretHeader: bridgeSecret,
      body: {
        issuer,
        subject: 'r01-local-syn-user',
        audience,
        email: 'localsyn@example.invalid',
        emailVerified: true,
        subjectExpiresAt: Date.now() + 3600_000,
      },
    });
    assert.equal(mismatchSt, 503, 'staging DB must fail closed when env mismatches to local-synthetic');
    assert.equal(mismatchBody.error, 'AUTH_UNAVAILABLE');
  });
});

test('R01: local-synthetic mode keeps synthetic OTP working and rejects ordinary phone without adapter', async (t) => {
  const { localPostgres } = await import('./local-postgres.mjs');
  const db = await localPostgres(t, { auth: true });
  const [st, reg] = await postgresAuth(db.authPool, {
    route: 'register',
    body: {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject: 'r01-local-syn-only',
      email: 'localsyn@example.invalid',
    },
  });
  assert.equal(st, 201);
  const tok = reg.session.token;
  await postgresAuth(db.authPool, { route: 'email/verify', token: tok, body: { token: reg.challenge.token } });

  const [realPhoneDeniedSt, realPhoneDeniedBody] = await postgresAuth(db.authPool, {
    route: 'otp/issue',
    token: tok,
    body: { phone: '+919876543210', purpose: 'REGISTRATION' },
  });
  assert.equal(realPhoneDeniedSt, 400);
  assert.equal(realPhoneDeniedBody.error, 'SYNTHETIC_ONLY');

  const [synOtpSt, synOtpBody] = await postgresAuth(db.authPool, {
    route: 'otp/issue',
    token: tok,
    body: { phone: '+910000000099', purpose: 'REGISTRATION' },
  });
  assert.equal(synOtpSt, 201);
  assert.match(synOtpBody.code, /^[0-9]{6}$/);
});
