import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const image = process.env.KEYCLOAK_IMAGE || 'quay.io/keycloak/keycloak:26.8.3';
const containerName = `manfund-kc-pkce-${process.pid}-${Date.now()}`;
const hostPort = Number(process.env.KEYCLOAK_PORT || 18080);
const baseUrl = `http://127.0.0.1:${hostPort}`;
const realm = 'manfund-pkce-trial';
const clientId = 'manfund-web-pkce';
const redirectUri = 'http://127.0.0.1:18081/callback';

function docker(args, opts = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

function b64url(buf) {
  return buf.toString('base64url');
}

function extractCookies(res, jar) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const raw of list) {
    const pair = raw.split(';', 1)[0];
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

let started = false;
try {
  const digest = docker(['image', 'inspect', image, '--format', '{{index .RepoDigests 0}}']).trim();
  const adminSecret = b64url(randomBytes(18));
  const userSecret = b64url(randomBytes(18));

  const t0 = Date.now();
  docker([
    'run', '-d', '--name', containerName,
    '-p', `127.0.0.1:${hostPort}:8080`,
    '-e', 'KC_BOOTSTRAP_ADMIN_USERNAME=trial-admin',
    '-e', `KC_BOOTSTRAP_ADMIN_PASSWORD=${adminSecret}`,
    image,
    'start-dev',
  ]);
  started = true;

  // Wait for master realm discovery
  const deadline = Date.now() + 120_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/realms/master/.well-known/openid-configuration`);
      if (res.ok) { ready = true; break; }
    } catch { /* wait for cold start */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  const coldStartMs = Date.now() - t0;
  assert.ok(ready, 'Keycloak failed to become ready within 120s');

  // 1. Obtain temporary admin token (loopback only, never persisted)
  const adminTokRes = await fetch(`${baseUrl}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: 'trial-admin',
      password: adminSecret,
    }),
  });
  assert.equal(adminTokRes.status, 200, 'admin token failed');
  const { access_token: adminToken } = await adminTokRes.json();
  const adminHeaders = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };

  // 2. Create synthetic realm, public PKCE S256 client, and synthetic user
  const rCreate = await fetch(`${baseUrl}/admin/realms`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ realm, enabled: true, sslRequired: 'none' }),
  });
  assert.equal(rCreate.status, 201, `realm create ${rCreate.status}`);

  const cCreate = await fetch(`${baseUrl}/admin/realms/${realm}/clients`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      clientId,
      enabled: true,
      publicClient: true,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      redirectUris: [redirectUri],
      attributes: { 'pkce.code.challenge.method': 'S256' },
    }),
  });
  assert.equal(cCreate.status, 201, `client create ${cCreate.status}`);

  const uCreate = await fetch(`${baseUrl}/admin/realms/${realm}/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      username: 'pkce-creator',
      email: 'pkce@example.invalid',
      emailVerified: true,
      firstName: 'Priya',
      lastName: 'DP',
      enabled: true,
      credentials: [{ type: 'password', value: userSecret, temporary: false }],
    }),
  });
  assert.equal(uCreate.status, 201, `user create ${uCreate.status}`);

  // 3. Realm discovery + real S256 PKCE authorization request
  const issuer = `${baseUrl}/realms/${realm}`;
  const doc = await (await fetch(`${issuer}/.well-known/openid-configuration`)).json();
  assert.equal(doc.issuer, issuer);

  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));

  const authUrl = new URL(doc.authorization_endpoint);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  const jar = new Map();
  const loginPage = await fetch(authUrl, { redirect: 'manual' });
  extractCookies(loginPage, jar);
  assert.equal(loginPage.status, 200, `expected login HTML 200, got ${loginPage.status}`);
  const html = await loginPage.text();
  const actionMatch = /<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/i.exec(html);
  assert.ok(actionMatch, 'could not locate Keycloak login form action');
  const formAction = actionMatch[1].replaceAll('&amp;', '&');

  // 4. Submit synthetic credentials & capture authorization code redirect
  const submit = await fetch(formAction, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      cookie: cookieHeader(jar),
    },
    body: new URLSearchParams({ username: 'pkce-creator', password: userSecret, credentialId: '' }),
  });
  extractCookies(submit, jar);
  assert.equal(submit.status, 302, `expected 302 callback redirect, got ${submit.status}`);
  const callback = new URL(submit.headers.get('location') || '');
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.equal(callback.searchParams.get('state'), state, 'PKCE state mismatch');
  const code = callback.searchParams.get('code');
  assert.ok(code, 'missing authorization code');

  // 5. Negative test: wrong PKCE verifier MUST fail closed (400)
  const badExchange = await fetch(doc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: b64url(randomBytes(32)),
    }),
  });
  assert.equal(badExchange.status, 400, 'wrong PKCE verifier should be rejected');

  // 6. Real exchange with correct S256 verifier (re-issue auth code because failed exchange may consume it)
  const authUrl2 = new URL(authUrl.href);
  authUrl2.searchParams.set('state', b64url(randomBytes(16)));
  const ssoRes = await fetch(authUrl2, { redirect: 'manual', headers: { cookie: cookieHeader(jar) } });
  assert.equal(ssoRes.status, 302, 'expected SSO redirect with code');
  const code2 = new URL(ssoRes.headers.get('location') || '').searchParams.get('code');
  assert.ok(code2, 'missing SSO authorization code');

  const tokRes = await fetch(doc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: code2,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  assert.equal(tokRes.status, 200, `token exchange failed ${tokRes.status}`);
  const tokens = await tokRes.json();
  assert.ok(tokens.id_token && tokens.access_token && tokens.refresh_token);

  // 7. Verify id_token cryptographic signature against realm JWKS + issuer/aud/nonce
  const [hdrB64, payB64, sigB64] = tokens.id_token.split('.');
  const header = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8'));
  const jwks = await (await fetch(doc.jwks_uri)).json();
  const jwk = jwks.keys.find(k => k.kid === header.kid && k.kty === 'RSA');
  assert.ok(jwk, `matching RSA JWKS key not found for kid=${header.kid}`);
  const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
  const sigValid = verify('RSA-SHA256', Buffer.from(`${hdrB64}.${payB64}`), pubKey, Buffer.from(sigB64, 'base64url'));
  assert.equal(sigValid, true, 'id_token RS256 signature verification failed');
  assert.equal(payload.iss, issuer);
  assert.equal(payload.aud, clientId);
  assert.equal(payload.nonce, nonce);
  assert.equal(payload.email, 'pkce@example.invalid');

  // 8. Logout & verify refresh token fails closed afterwards
  const logoutRes = await fetch(doc.end_session_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, refresh_token: tokens.refresh_token }),
  });
  assert.ok(logoutRes.status === 200 || logoutRes.status === 204, `logout failed ${logoutRes.status}`);
  const postLogout = await fetch(doc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tokens.refresh_token,
    }),
  });
  assert.equal(postLogout.status, 400, 'refresh token should fail after logout');

  const evidence = {
    check: 'R01 Keycloak 26.8.3 local PKCE S256 + JWKS RS256 + logout trial',
    decisionRef: 'ADR-008',
    checkedUtc: new Date().toISOString(),
    result: 'PASS_LOCAL_PKCE',
    image,
    repoDigest: digest,
    coldStartMs,
    issuer,
    assertions: [
      'created ephemeral synthetic realm, public PKCE S256 client, and non-staff user',
      'authorization request returned Keycloak login form and issued code with matching state',
      'wrong PKCE code_verifier failed closed (400)',
      'valid PKCE S256 exchange returned id_token, access_token, and refresh_token (200)',
      'id_token RS256 signature verified cryptographically against live JWKS (iss, aud, nonce, email)',
      'end_session_endpoint logout revoked refresh_token (post-logout refresh rejected 400)',
    ],
    notRun: [
      'real Google OAuth / social broker login (requires user OAuth client credentials)',
      'TOTP hardware/app MFA enrollment in Keycloak realm',
      'R02 (ZITADEL) / R03 (SuperTokens) comparison',
    ],
  };
  if (process.env.WRITE_EVIDENCE === '1') {
    writeFileSync(resolve(root, 'docs/evidence/R01-keycloak-pkce.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  }
  console.log('PASS R01 Keycloak PKCE S256', JSON.stringify({ coldStartMs, kid: header.kid, sigValid }));
} finally {
  if (started) {
    try { docker(['rm', '-f', '-v', containerName]); } catch (e) { console.error('Cleanup failed:', e.message); }
  }
}
