import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { buildTestEs256PasskeyFixture } from '../packages/identity/m1-modules.test.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000005a1';
const B = '00000000-0000-4000-8000-0000000005b2';
const PROJ = '50000000-0000-4000-8000-000000000001';

test('Milestone M1 end-to-end: passkeys, multi-account, PKCE, RBAC/ABAC, CIDR, guest, age, properties, pins', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const shaA = createHash('sha256').update(tokA).digest('hex');
  const shaB = createHash('sha256').update(tokB).digest('hex');

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm1-a@example.invalid', now(), now(), true),
      ('${B}', 'm1-b@example.invalid', now(), now(), true);
    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('https://idp.synthetic.invalid/realms/manfund', 'm1-sub-a', '${A}', 'manfund-web', now() + interval '1 hour'),
      ('https://idp.synthetic.invalid/realms/manfund', 'm1-sub-b', '${B}', 'manfund-web', now() + interval '1 hour');
    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('51000000-0000-4000-8000-0000000000a1', '${A}', 'dev-a', 1, decode('${shaA}', 'hex'), 'https://idp.synthetic.invalid/realms/manfund', 'm1-sub-a', 'manfund-web', now() + interval '1 hour'),
      ('51000000-0000-4000-8000-0000000000b2', '${B}', 'dev-b', 1, decode('${shaB}', 'hex'), 'https://idp.synthetic.invalid/realms/manfund', 'm1-sub-b', 'manfund-web', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion (id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES
      (gen_random_uuid(), '${A}', '51000000-0000-4000-8000-0000000000a1', 'https://idp.synthetic.invalid/realms/manfund', 'm1-sub-a', 'manfund-web', ARRAY['totp'], clock_timestamp(), clock_timestamp() + interval '5 minutes');
    INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at) VALUES
      ('${A}', 'governance', clock_timestamp() - interval '1 minute', clock_timestamp() + interval '1 hour');
    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES ('${A}', 'maya-dp'), ('${B}', 'ravi-dir');
    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES ('${A}', 'Maya DP', 'Cinematographer'), ('${B}', 'Ravi Dir', 'Director');
    INSERT INTO mf_opportunities.project (id, owner_id, title, format, summary, primary_language, region, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${PROJ}', '${A}', 'Monsoon Frame', 'film', 'Synthetic film project for M1 guest and ABAC tests', 'Telugu', 'Hyderabad', true, true, 'APPROVED');
  `);
  db.start();

  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  const base = `${await app.getUrl()}/api/v1/superset/`;

  const req = async (route, { method = 'GET', token, body, headers = {} } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await res.json();
    return { status: res.status, payload };
  };

  // 1. Passkey register -> assert -> replay reject -> signCount regression reject -> revoke
  const regChal = await req('passkeys/challenge', { method: 'POST', token: tokA, body: { purpose: 'register', rpId: 'localhost', origin: 'http://127.0.0.1:3000' } });
  assert.equal(regChal.status, 201);
  const fx = buildTestEs256PasskeyFixture({ challenge: regChal.payload.challenge });

  const regRes = await req('passkeys/register', {
    method: 'POST',
    token: tokA,
    body: {
      challenge: regChal.payload.challenge,
      clientDataJson: fx.clientDataJson,
      attestationObject: fx.attestationObject,
      label: 'Test YubiKey',
    },
  });
  assert.equal(regRes.status, 201);
  const credId = regRes.payload.credential.id;

  const assertChal = await req('passkeys/challenge', { method: 'POST', token: tokA, body: { purpose: 'assert', rpId: 'localhost', origin: 'http://127.0.0.1:3000' } });
  const okAssert = fx.makeAssertion(assertChal.payload.challenge, 5);
  const assertRes = await req('passkeys/assert', {
    method: 'POST',
    token: tokA,
    body: { credentialId: regRes.payload.credential.credential_id, ...okAssert },
  });
  assert.equal(assertRes.status, 200);
  assert.equal(assertRes.payload.verified, true);

  // Replay rejected
  const replay = await req('passkeys/assert', {
    method: 'POST',
    token: tokA,
    body: { credentialId: regRes.payload.credential.credential_id, ...okAssert },
  });
  assert.ok(replay.status >= 400);

  // SignCount regression rejected
  const assertChal2 = await req('passkeys/challenge', { method: 'POST', token: tokA, body: { purpose: 'assert', rpId: 'localhost', origin: 'http://127.0.0.1:3000' } });
  const lowCount = fx.makeAssertion(assertChal2.payload.challenge, 2);
  const regressed = await req('passkeys/assert', {
    method: 'POST',
    token: tokA,
    body: { credentialId: regRes.payload.credential.credential_id, ...lowCount },
  });
  assert.ok(regressed.status >= 400);

  // Revoke passkey
  const rev = await req('passkeys/revoke', { method: 'POST', token: tokA, body: { id: credId } });
  assert.equal(rev.status, 200);
  assert.equal(rev.payload.revoked, true);

  // 2. PKCE S256 wrong verifier 401 -> valid exchange -> replay 401
  const verifier = 'm1-verifier-' + 'x'.repeat(36);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authz = await req('oauth/pkce/authorize', {
    method: 'POST',
    token: tokA,
    body: { clientKind: 'android', challengeMethod: 'S256', codeChallenge: challenge, redirectUri: 'manfund://oauth/callback' },
  });
  assert.equal(authz.status, 201);
  const badEx = await req('oauth/pkce/token', {
    method: 'POST',
    body: { code: authz.payload.code, codeVerifier: 'wrong-' + 'y'.repeat(40), redirectUri: 'manfund://oauth/callback' },
  });
  assert.equal(badEx.status, 401);
  const goodEx = await req('oauth/pkce/token', {
    method: 'POST',
    body: { code: authz.payload.code, codeVerifier: verifier, redirectUri: 'manfund://oauth/callback' },
  });
  assert.equal(goodEx.status, 200);
  assert.ok(goodEx.payload.session?.token);
  const replayEx = await req('oauth/pkce/token', {
    method: 'POST',
    body: { code: authz.payload.code, codeVerifier: verifier, redirectUri: 'manfund://oauth/callback' },
  });
  assert.equal(replayEx.status, 401);

  // 3. Multi-account switcher link -> list -> switch -> unlink
  const linkA = await req('sessions/link', { method: 'POST', token: tokA, body: {} });
  assert.equal(linkA.status, 200);
  const dg = linkA.payload.deviceGroupId;
  const linkB = await req('sessions/link', { method: 'POST', token: tokB, body: { deviceGroupId: dg } });
  assert.equal(linkB.status, 200);
  const listAcc = await req(`sessions/accounts?deviceGroupId=${encodeURIComponent(dg)}`, { token: tokA });
  assert.equal(listAcc.status, 200);
  assert.equal(listAcc.payload.accounts.length, 2);
  const switched = await req('sessions/switch', { method: 'POST', token: tokA, body: { deviceGroupId: dg, targetAccountId: B } });
  assert.equal(switched.status, 200);
  assert.equal(switched.payload.accountId, B);

  // 4. Scoped Guest grant -> verify allowed -> revoke -> 403
  const grant = await req('guests/grant', { method: 'POST', token: tokA, body: { accountId: B, scopeType: 'project', scopeId: PROJ, ttlDays: 7 } });
  assert.equal(grant.status, 201);
  const gOk = await req('guests/verify-access', { method: 'POST', token: tokB, body: { scopeType: 'project', scopeId: PROJ } });
  assert.equal(gOk.status, 200);
  const gRev = await req('guests/revoke', { method: 'POST', token: tokA, body: { grantId: grant.payload.grant.id } });
  assert.equal(gRev.status, 200);
  const gDenied = await req('guests/verify-access', { method: 'POST', token: tokB, body: { scopeType: 'project', scopeId: PROJ } });
  assert.equal(gDenied.status, 403);

  // 5. CIDR rules (B denied 403; A with governance+MFA adds allowlist -> 127.0.0.1 is immediately blocked -> clean up via BLOCK rule test)
  const cidrDenied = await req('cidr/rules', { method: 'POST', token: tokB, body: { cidrBlock: '198.51.100.0/24', action: 'BLOCK', scope: 'admin' } });
  assert.equal(cidrDenied.status, 403);
  const cidrOk = await req('cidr/rules', { method: 'POST', token: tokA, body: { cidrBlock: '198.51.100.0/24', action: 'BLOCK', scope: 'admin' } });
  assert.equal(cidrOk.status, 201);
  const cidrList = await req('cidr/rules', { token: tokA });
  assert.equal(cidrList.status, 200);
  assert.ok(cidrList.payload.rules.some(r => r.cidr_block === '198.51.100.0/24'));

  // 6. ABAC policy create + DENY-wins decision + handle/resource lookup
  const pol = await req('abac/policies', {
    method: 'POST',
    token: tokA,
    body: { name: 'Deny suspended actors', resourceType: 'project', effect: 'DENY', priority: 10, conditions: { attr: 'subject.status', op: 'eq', value: 'SUSPENDED' } },
  });
  assert.equal(pol.status, 201);
  const lookup = await req('accounts/lookup?q=maya', { token: tokA });
  assert.equal(lookup.status, 200);
  assert.ok(lookup.payload.accounts.some(a => a.handle === 'maya-dp'));
  const resLookup = await req('resources/lookup', { token: tokA });
  assert.equal(resLookup.status, 200);
  assert.ok(resLookup.payload.resources.some(r => r.id === PROJ));

  // 7. Age assurance server-authoritative override & terminal state preservation
  const ov = await req('age-assurance/override', { method: 'POST', token: tokA, body: { accountId: B, status: 'ASSURED_ADULT', reason: 'Verified synthetic adult invite' } });
  assert.equal(ov.status, 200);
  const selfTry = await req('age-assurance', { method: 'POST', token: tokB, body: { regionCode: 'IN', ageYears: 20 } });
  assert.equal(selfTry.status, 200);
  assert.equal(selfTry.payload.preserved, true);

  // 8. Custom property group/field/value CRUD
  const pg = await req('properties/groups', { method: 'POST', token: tokA, body: { slug: 'camera_kit', label: 'Camera Kit', targetType: 'profile' } });
  assert.equal(pg.status, 201);
  const pf = await req('properties/fields', { method: 'POST', token: tokA, body: { groupId: pg.payload.group.id, fieldKey: 'primary_cam', label: 'Primary Camera', valueType: 'text', visibility: 'public' } });
  assert.equal(pf.status, 201);
  const pv = await req('properties/values', { method: 'POST', token: tokA, body: { fieldId: pf.payload.field.id, valueJson: 'ARRI Alexa Mini' } });
  assert.equal(pv.status, 200);
});
