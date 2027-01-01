import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import {
  executeOidcLogout,
  OIDC_SESSION_COOKIE,
  OIDC_TX_COOKIE,
  resetOidcCircuitBreakers,
  signCookiePayload,
} from './oidc-server.ts';
import {
  isProtectedRoutePath,
  resolveAccountStage,
  resolveRouteRedirect,
  sanitizeNextPath,
} from './onboarding-machine.ts';

const webRequire = createRequire(new URL('../package.json', import.meta.url));
const nextServerHref = pathToFileURL(webRequire.resolve('next/server')).href;
const { NextRequest } = await import(nextServerHref);

async function loadAuthRoute(relPath) {
  const source = readFileSync(new URL(`../app/api/${relPath}/route.ts`, import.meta.url), 'utf8');
  const js = ts
    .transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText
    .replaceAll("'next/server'", JSON.stringify(nextServerHref))
    .replace(/from ['"][.\/]+packages\/identity\/provider-mfa\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../../../packages/identity/provider-mfa.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/identity\/provider-recovery\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../../../packages/identity/provider-recovery.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+lib\/oidc-server['"]/g, 'from ' + JSON.stringify(new URL('./oidc-server.ts', import.meta.url).href));
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

function makeSignedIdToken({ issuer, clientId, sub, nonce, kid, privateKey, email = 'creator@example.invalid' }) {
  const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
  const pay = Buffer.from(
    JSON.stringify({
      iss: issuer,
      aud: clientId,
      sub,
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
      email,
      email_verified: true,
    }),
  ).toString('base64url');
  const sig = sign('RSA-SHA256', Buffer.from(`${hdr}.${pay}`), privateKey).toString('base64url');
  return `${hdr}.${pay}.${sig}`;
}

test('J04: oidc/start preserves select_account for Google, login otherwise, max_age=0, and mfaAction overrides', async t => {
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const saved = { OIDC_ISSUER: process.env.OIDC_ISSUER, OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID };
  process.env.OIDC_ISSUER = issuer;
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  resetOidcCircuitBreakers();
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ authorization_endpoint: `${issuer}/protocol/openid-connect/auth` }),
  );
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetOidcCircuitBreakers();
  });

  const { GET: startGet } = await loadAuthRoute('auth/oidc/start');

  // Google login -> select_account + max_age=0 + kc_idp_hint=google
  const googleRes = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider=google&next=/projects'),
  );
  assert.equal(googleRes.status, 307);
  const googleLoc = new URL(googleRes.headers.get('location'));
  assert.equal(googleLoc.searchParams.get('prompt'), 'select_account');
  assert.equal(googleLoc.searchParams.get('max_age'), '0');
  assert.equal(googleLoc.searchParams.get('kc_idp_hint'), 'google');
  assert.equal(googleLoc.searchParams.get('code_challenge_method'), 'S256');

  // Keycloak login -> login + max_age=0 + no kc_idp_hint
  const kcRes = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider=keycloak'),
  );
  const kcLoc = new URL(kcRes.headers.get('location'));
  assert.equal(kcLoc.searchParams.get('prompt'), 'login');
  assert.equal(kcLoc.searchParams.get('max_age'), '0');
  assert.equal(kcLoc.searchParams.get('kc_idp_hint'), null);

  // MFA action on active Google session preserves kc_idp_hint=google while forcing prompt=login
  const googleSession = signCookiePayload({
    issuer,
    subject: 'sub-google-1',
    email: 'g@example.invalid',
    name: 'Google User',
    emailVerified: true,
    provider: 'google',
    authenticatedAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  });
  const mfaRes = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?purpose=verify-mfa', {
      headers: { cookie: `${OIDC_SESSION_COOKIE}=${googleSession}; mf_session=sess_tok_1234567890` },
    }),
  );
  const mfaLoc = new URL(mfaRes.headers.get('location'));
  assert.equal(mfaLoc.searchParams.get('prompt'), 'login');
  assert.equal(mfaLoc.searchParams.get('max_age'), '0');
  assert.equal(mfaLoc.searchParams.get('kc_idp_hint'), 'google');
});

test('J04: abandoned/invalid callbacks clean up tx safely without clobbering another active tab, and orphan sessions are revoked', async t => {
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const saved = {
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
  };
  process.env.OIDC_ISSUER = issuer;
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  process.env.OIDC_BRIDGE_SECRET = 'j04-synthetic-bridge-secret';
  resetOidcCircuitBreakers();
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetOidcCircuitBreakers();
  });

  const { GET: callbackGet } = await loadAuthRoute('auth/callback');

  const activeTx = signCookiePayload({
    state: 'tab-b-state',
    nonce: 'nonce-b',
    codeVerifier: 'ver-b',
    callbackUrl: 'http://127.0.0.1:3000/api/auth/callback',
    provider: 'keycloak',
    exp: Date.now() + 60_000,
  });

  // Abandoned Tab A with matching state clears OIDC_TX_COOKIE
  const abandonMatch = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?error=access_denied&state=tab-b-state', {
      headers: { cookie: `${OIDC_TX_COOKIE}=${activeTx}` },
    }),
  );
  assert.equal(abandonMatch.status, 307);
  assert.equal(abandonMatch.cookies.get(OIDC_TX_COOKIE)?.maxAge, 0);

  // Stale abandoned Tab A with DIFFERENT state preserves Tab B's active unexpired OIDC_TX_COOKIE
  const abandonOther = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?error=access_denied&state=tab-a-old', {
      headers: { cookie: `${OIDC_TX_COOKIE}=${activeTx}` },
    }),
  );
  assert.equal(abandonOther.status, 307);
  assert.equal(abandonOther.cookies.get(OIDC_TX_COOKIE), undefined);

  // State-less abandoned callback (?error= with no state) also preserves Tab B's active unexpired OIDC_TX_COOKIE
  const abandonNoState = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?error=access_denied', {
      headers: { cookie: `${OIDC_TX_COOKIE}=${activeTx}` },
    }),
  );
  assert.equal(abandonNoState.status, 307);
  assert.equal(abandonNoState.cookies.get(OIDC_TX_COOKIE), undefined);

  // Expired tx cookie is cleared on callback
  const expiredTx = signCookiePayload({
    state: 'old-state',
    nonce: 'nonce-old',
    codeVerifier: 'ver-old',
    callbackUrl: 'http://127.0.0.1:3000/api/auth/callback',
    provider: 'keycloak',
    exp: Date.now() - 1000,
  });
  const expiredRes = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c1&state=old-state', {
      headers: { cookie: `${OIDC_TX_COOKIE}=${expiredTx}` },
    }),
  );
  assert.equal(expiredRes.status, 307);
  assert.match(expiredRes.headers.get('location'), /oidc_error=invalid_state/);
  assert.equal(expiredRes.cookies.get(OIDC_TX_COOKIE)?.maxAge, 0);

  // Orphan session minted by local-login is revoked if GET /auth/me fails (503) or returns invalid stage
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'j04-kid' };
  const idToken = makeSignedIdToken({
    issuer,
    clientId: 'manfund-web',
    sub: 'sub-j04-1',
    nonce: 'nonce-b',
    kid: jwk.kid,
    privateKey,
  });
  const revokedTokens = [];
  let mockMeStage = null;
  let mockMeStatus = 503;

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration')) {
      return Response.json({ token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    }
    if (u.endsWith('/token')) return Response.json({ id_token: idToken });
    if (u.endsWith('/keys')) return Response.json({ keys: [jwk] });
    if (u.endsWith('/auth/oidc/local-login')) {
      return Response.json({ account: { accountId: 'a1' }, session: { token: 'orphan_session_1234567890' } });
    }
    if (u.endsWith('/auth/me')) {
      return Response.json(mockMeStage ? { stage: mockMeStage } : { error: 'AUTH_UNAVAILABLE' }, { status: mockMeStatus });
    }
    if (u.endsWith('/auth/session/revoke')) {
      revokedTokens.push({ auth: init?.headers?.authorization, body: JSON.parse(String(init?.body ?? '{}')) });
      return Response.json({ revoked: true }, { status: 200 });
    }
    assert.fail(`Unexpected fetch URL: ${u}`);
  });

  const meFailRes = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c1&state=tab-b-state', {
      headers: { cookie: `${OIDC_TX_COOKIE}=${activeTx}` },
    }),
  );
  assert.match(meFailRes.headers.get('location'), /oidc_error=account_state_unavailable/);
  assert.equal(meFailRes.cookies.get(OIDC_TX_COOKIE)?.maxAge, 0);
  assert.equal(meFailRes.cookies.get('mf_session'), undefined);
  assert.deepEqual(revokedTokens, [{ auth: 'Bearer orphan_session_1234567890', body: { current: true } }]);

  // Server-driven stage redirects: new account ignores tx.next, READY honors permitted tx.next
  const txWithNext = signCookiePayload({
    state: 'tab-b-state',
    nonce: 'nonce-b',
    codeVerifier: 'ver-b',
    callbackUrl: 'http://127.0.0.1:3000/api/auth/callback',
    provider: 'google',
    next: '/projects',
    exp: Date.now() + 60_000,
  });
  mockMeStatus = 200;
  for (const [stage, expected] of [
    ['NEEDS_EMAIL_VERIFY', 'http://127.0.0.1:3000/signup?step=email'],
    ['NEEDS_PHONE_OTP', 'http://127.0.0.1:3000/signup?step=otp'],
    ['NEEDS_CONSENT', 'http://127.0.0.1:3000/signup?step=consent'],
    ['NEEDS_ONBOARDING', 'http://127.0.0.1:3000/onboarding'],
    ['NEEDS_PROFILE', 'http://127.0.0.1:3000/profile/edit'],
    ['READY', 'http://127.0.0.1:3000/projects'],
  ]) {
    mockMeStage = stage;
    const res = await callbackGet(
      new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c2&state=tab-b-state', {
        headers: { host: '127.0.0.1:3000', cookie: `${OIDC_TX_COOKIE}=${txWithNext}` },
      }),
    );
    assert.equal(res.headers.get('location'), expected, `stage=${stage}`);
  }
});

test('J04: executeOidcLogout retains mf_session on revoke failure (503), treats 401 as already revoked, and succeeds on safe retry', async () => {
  resetOidcCircuitBreakers();
  const req = new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout', {
    method: 'POST',
    headers: {
      host: '127.0.0.1:3000',
      origin: 'http://127.0.0.1:3000',
      cookie: 'mf_session=valid_session_token_1234567890; mf_oidc_session=stub; mf_oidc_tx=tx',
    },
  });

  // 1. Revoke fails with 503 -> 503 SESSION_REVOKE_FAILED, keep mf_session & mf_oidc_session for retry
  const partialRes = await executeOidcLogout(req, {
    env: {},
    apiPort: 3999,
    fetchImpl: async () => Response.json({ error: 'AUTH_UNAVAILABLE' }, { status: 503 }),
  });
  assert.equal(partialRes.status, 503);
  assert.equal(partialRes.body.cleared, false);
  assert.equal(partialRes.body.dbRevoked, false);
  assert.equal(partialRes.body.error, 'SESSION_REVOKE_FAILED');
  assert.deepEqual(partialRes.clearCookies, [OIDC_TX_COOKIE]);

  // 2. Retry succeeds with 401 (already revoked on server) -> 200 cleared + dbRevoked: true
  resetOidcCircuitBreakers();
  const alreadyRevoked = await executeOidcLogout(req, {
    env: {},
    apiPort: 3999,
    fetchImpl: async () => Response.json({ error: 'SESSION_REQUIRED' }, { status: 401 }),
  });
  assert.equal(alreadyRevoked.status, 200);
  assert.equal(alreadyRevoked.body.cleared, true);
  assert.equal(alreadyRevoked.body.dbRevoked, true);
  assert.deepEqual(alreadyRevoked.clearCookies, [OIDC_TX_COOKIE, OIDC_SESSION_COOKIE, 'mf_session']);

  // 3. Retry succeeds with 200 -> 200 cleared + dbRevoked: true
  resetOidcCircuitBreakers();
  const okRes = await executeOidcLogout(req, {
    env: {},
    apiPort: 3999,
    fetchImpl: async () => Response.json({ revoked: true }, { status: 200 }),
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.cleared, true);
  assert.equal(okRes.body.dbRevoked, true);
  assert.deepEqual(okRes.clearCookies, [OIDC_TX_COOKIE, OIDC_SESSION_COOKIE, 'mf_session']);
});

test('J04: orphan session revoke failure logs token-free diagnostic without masking original login error', async t => {
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const saved = {
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
  };
  process.env.OIDC_ISSUER = issuer;
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  process.env.OIDC_BRIDGE_SECRET = 'j04-synthetic-bridge-secret';
  resetOidcCircuitBreakers();
  const warnings = [];
  t.mock.method(console, 'warn', line => warnings.push(String(line)));
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetOidcCircuitBreakers();
  });

  const { GET: callbackGet } = await loadAuthRoute('auth/callback');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'j04-orphan-kid' };
  const secretToken = 'orphan_secret_token_do_not_log_12345';
  const idToken = makeSignedIdToken({
    issuer,
    clientId: 'manfund-web',
    sub: 'sub-orphan-log',
    nonce: 'nonce-o',
    kid: jwk.kid,
    privateKey,
  });
  const tx = signCookiePayload({
    state: 'state-o',
    nonce: 'nonce-o',
    codeVerifier: 'ver-o',
    callbackUrl: 'http://127.0.0.1:3000/api/auth/callback',
    provider: 'keycloak',
    exp: Date.now() + 60_000,
  });

  t.mock.method(globalThis, 'fetch', async url => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration')) {
      return Response.json({ token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    }
    if (u.endsWith('/token')) return Response.json({ id_token: idToken });
    if (u.endsWith('/keys')) return Response.json({ keys: [jwk] });
    if (u.endsWith('/auth/oidc/local-login')) {
      return Response.json({ account: { accountId: 'a1' }, session: { token: secretToken } });
    }
    if (u.endsWith('/auth/me')) return Response.json({ error: 'AUTH_UNAVAILABLE' }, { status: 503 });
    if (u.endsWith('/auth/session/revoke')) return Response.json({ error: 'AUTH_UNAVAILABLE' }, { status: 503 });
    assert.fail(`Unexpected fetch URL: ${u}`);
  });

  const res = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c1&state=state-o', {
      headers: { host: '127.0.0.1:3000', cookie: `${OIDC_TX_COOKIE}=${tx}` },
    }),
  );
  assert.equal(res.status, 307);
  assert.match(res.headers.get('location'), /oidc_error=account_state_unavailable/);
  assert.ok(warnings.some(line => line.includes('orphan_session_revoke_failed')));
  assert.ok(warnings.every(line => !line.includes(secretToken)), 'token must never be logged');
});

test('J04: onboarding-machine waits on CHECKING and sanitizeNextPath blocks /api/, control chars, and encoded slashes', () => {
  assert.equal(resolveRouteRedirect('CHECKING', '/projects'), null);
  assert.equal(resolveRouteRedirect('CHECKING', '/vault'), null);
  assert.equal(resolveRouteRedirect('CHECKING', '/profile/edit'), null);
  assert.equal(isProtectedRoutePath('/vault'), true);
  assert.equal(isProtectedRoutePath('/profile/edit'), true);
  assert.equal(isProtectedRoutePath('/login'), false);
  assert.equal(isProtectedRoutePath('/help'), false);

  assert.equal(sanitizeNextPath('/api/auth/oidc/logout'), null);
  assert.equal(sanitizeNextPath('/api'), null);
  assert.equal(sanitizeNextPath('/projects/../api/auth/oidc/logout'), null);
  assert.equal(sanitizeNextPath('/projects/%2e%2e/api/auth/oidc/logout'), null);
  assert.equal(sanitizeNextPath('/projects/../login'), null);
  assert.equal(sanitizeNextPath('/./signup?step=otp'), null);
  assert.equal(sanitizeNextPath('/LOGIN'), null);
  assert.equal(sanitizeNextPath('/API/v1/auth/me'), null);
  assert.equal(sanitizeNextPath('/projects\r\nX-Test:1'), null);
  assert.equal(sanitizeNextPath('/%2f/evil.example'), null);
  assert.equal(sanitizeNextPath('/%5cevil.example'), null);
  assert.equal(sanitizeNextPath('/login?next=/projects'), null);
  assert.equal(sanitizeNextPath('/signup?step=otp'), null);
  assert.equal(sanitizeNextPath('/projects?tab=mine'), '/projects?tab=mine');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=/projects/../onboarding'), '/');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=/ONBOARDING?step=2'), '/');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=/projects?tab=mine'), '/projects?tab=mine');

  assert.equal(
    resolveAccountStage({ accountId: 'a1', status: 'CONTACTS_VERIFIED', ageEligible: true, stage: 'READY', hasHandle: true, hasProfile: true }),
    'READY',
  );
});
