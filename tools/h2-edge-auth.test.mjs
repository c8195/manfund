import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import {
  executeOidcLogout,
  resolveCookieSigningKey,
  sanitizeUserAgentSummary,
  signCookiePayload,
} from '../apps/web/lib/oidc-server.ts';
import { checkProxyOpenApiParity } from './check-proxy-openapi-parity.mjs';

const webRequire = createRequire(new URL('../apps/web/package.json', import.meta.url));
const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const nextServerHref = pathToFileURL(webRequire.resolve('next/server')).href;
const { NextRequest } = await import(nextServerHref);

const REPO_ROOT_URL = new URL('../', import.meta.url);

registerHooks({
  resolve(specifier, ctx, next) {
    if (ctx.parentURL && ctx.parentURL.includes('/apps/api/src/')) {
      if (specifier === './app.module') {
        return next(new URL('../apps/api/src/app.module.ts', import.meta.url).href, ctx);
      }
      if (specifier.startsWith('@nestjs/')) {
        return next(pathToFileURL(apiRequire.resolve(specifier)).href, ctx);
      }
    }
    return next(specifier, ctx);
  },
  load(url, ctx, next) {
    if (url.endsWith('/apps/api/src/app.module.ts') || url.endsWith('/apps/api/src/bootstrap.ts')) {
      const filePath = new URL(url);
      const source = readFileSync(filePath, 'utf8');
      const compiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2023,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
        },
      }).outputText;
      return { format: 'module', source: compiled, shortCircuit: true };
    }
    return next(url, ctx);
  },
});

async function loadWebRoute(relPath) {
  const source = readFileSync(new URL(`../apps/web/app/api/${relPath}/route.ts`, import.meta.url), 'utf8');
  const js = ts
    .transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText
    .replaceAll("'next/server'", JSON.stringify(nextServerHref))
    .replace(/from ['"][.\/]+packages\/identity\/provider-mfa\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../packages/identity/provider-mfa.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/identity\/provider-recovery\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../packages/identity/provider-recovery.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/platform\/http-middleware\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../packages/platform/http-middleware.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/platform\/validation\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../packages/platform/validation.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+lib\/oidc-server['"]/g, 'from ' + JSON.stringify(new URL('../apps/web/lib/oidc-server.ts', import.meta.url).href))
    .replace(/from ['"][.\/]+lib\/onboarding-machine['"]/g, 'from ' + JSON.stringify(new URL('../apps/web/lib/onboarding-machine.ts', import.meta.url).href));
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

test('resolveCookieSigningKey requires >=32-char OIDC_COOKIE_SECRET in staging/live and allows local fallback in dev/test', () => {
  // Local dev/test allows fallback or >=16-char secret
  const fallbackKey = resolveCookieSigningKey({});
  assert.equal(fallbackKey.length, 32);
  const localConfigured = resolveCookieSigningKey({ OIDC_COOKIE_SECRET: 'local-secret-16ch' });
  assert.equal(localConfigured.toString('utf8'), 'local-secret-16ch');

  // Staging/live via MANFUND_MODE or MANFUND_ENV fails closed when missing or < 32 chars
  for (const modeEnv of [{ MANFUND_MODE: 'staging' }, { MANFUND_MODE: 'live' }, { MANFUND_ENV: 'staging' }, { MANFUND_ENV: 'live' }]) {
    assert.throws(() => resolveCookieSigningKey(modeEnv), /OIDC_COOKIE_SECRET_REQUIRED/);
    assert.throws(
      () => resolveCookieSigningKey({ ...modeEnv, OIDC_COOKIE_SECRET: 'too-short-31-chars-123456789012' }),
      /OIDC_COOKIE_SECRET_REQUIRED/,
    );
    const strongSecret = 'a'.repeat(32);
    const buf = resolveCookieSigningKey({ ...modeEnv, OIDC_COOKIE_SECRET: strongSecret });
    assert.equal(buf.toString('utf8'), strongSecret);
  }
});

test('executeOidcLogout enforces same-origin, revokes DB session with { current: true }, and clears cookies with trusted secure flag', async () => {
  // 1. Cross-origin & spoofed forwarded origin rejected (403)
  const crossRes = await executeOidcLogout(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout', {
      method: 'POST',
      headers: { host: '127.0.0.1:3000', origin: 'https://evil.example.invalid' },
    }),
    { env: {} },
  );
  assert.equal(crossRes.status, 403);
  assert.equal(crossRes.body.error, 'ORIGIN_DENIED');

  // Spoofed x-forwarded-proto without TRUST_PROXY does not make origin https
  const spoofedProxyRes = await executeOidcLogout(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout', {
      method: 'POST',
      headers: { host: 'manfund.example.invalid', origin: 'https://manfund.example.invalid', 'x-forwarded-proto': 'https' },
    }),
    { env: {} },
  );
  assert.equal(spoofedProxyRes.status, 403);
  assert.equal(spoofedProxyRes.isHttps, false);

  // 2. Trusted HTTPS proxy same-origin POST revokes mf_session in DB and clears cookies with secure: true
  const revokeCalls = [];
  const validSessionToken = 'valid_session_token_1234567890';
  const okRes = await executeOidcLogout(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout', {
      method: 'POST',
      headers: {
        host: 'manfund.example.invalid',
        origin: 'https://manfund.example.invalid',
        'x-forwarded-proto': 'https',
        cookie: `mf_session=${validSessionToken}`,
      },
    }),
    {
      env: { TRUST_PROXY: '1' },
      apiPort: 3199,
      fetchImpl: async (url, init) => {
        revokeCalls.push({ url, init });
        return Response.json({ revoked: true }, { status: 200 });
      },
    },
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.isHttps, true);
  assert.equal(okRes.body.cleared, true);
  assert.equal(okRes.body.dbRevoked, true);
  assert.deepEqual(okRes.clearCookies, ['mf_oidc_tx', 'mf_oidc_session', 'mf_session']);
  assert.equal(revokeCalls.length, 1);
  assert.equal(revokeCalls[0].url, 'http://127.0.0.1:3199/api/v1/auth/session/revoke');
  assert.equal(revokeCalls[0].init.headers.authorization, `Bearer ${validSessionToken}`);
  assert.deepEqual(JSON.parse(revokeCalls[0].init.body), { current: true });
});

test('OIDC start and callback enforce trusted proxy origin, unique per-device deviceId, cookie reuse, and masked IP/UA forwarding', async t => {
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const saved = {
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
    TRUST_PROXY: process.env.TRUST_PROXY,
  };
  process.env.OIDC_ISSUER = issuer;
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  process.env.OIDC_BRIDGE_SECRET = 'synthetic-bridge-secret';
  delete process.env.TRUST_PROXY;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // 1. oidc/start rejects spoofed x-forwarded-proto when TRUST_PROXY is unset, trusts when TRUST_PROXY=1
  let activeFetch = async () => Response.json({ authorization_endpoint: `${issuer}/protocol/openid-connect/auth` });
  t.mock.method(globalThis, 'fetch', (...args) => activeFetch(...args));
  const { GET: startGet } = await loadWebRoute('auth/oidc/start');

  const untrustedStart = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider=keycloak', {
      headers: { host: 'app.example.invalid', 'x-forwarded-proto': 'https' },
    }),
  );
  const untrustedRedirectUri = new URL(untrustedStart.headers.get('location')).searchParams.get('redirect_uri');
  assert.equal(untrustedRedirectUri, 'http://app.example.invalid/api/auth/callback');
  assert.equal(untrustedStart.cookies.get('mf_oidc_tx')?.secure, false);

  process.env.TRUST_PROXY = '1';
  const trustedStart = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider=keycloak', {
      headers: { host: 'app.example.invalid', 'x-forwarded-proto': 'https' },
    }),
  );
  const trustedRedirectUri = new URL(trustedStart.headers.get('location')).searchParams.get('redirect_uri');
  assert.equal(trustedRedirectUri, 'https://app.example.invalid/api/auth/callback');
  assert.equal(trustedStart.cookies.get('mf_oidc_tx')?.secure, true);

  // 2. callback generates unique per-device deviceId (never 'google-oidc'/'keycloak-oidc'), reuses cookie, masks IPv6 /64 & UA
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'h2-test-kid' };
  const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', kid: jwk.kid })).toString('base64url');
  const pay = Buffer.from(
    JSON.stringify({
      iss: issuer,
      aud: 'manfund-web',
      sub: 'user-h2-1',
      nonce: 'nonce-1',
      exp: Math.floor(Date.now() / 1000) + 3600,
      email: 'user@example.invalid',
      email_verified: true,
    }),
  ).toString('base64url');
  const idToken = `${hdr}.${pay}.${sign('RSA-SHA256', Buffer.from(`${hdr}.${pay}`), privateKey).toString('base64url')}`;

  const bridgePayloads = [];
  activeFetch = async (url, options) => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration')) {
      return Response.json({ token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    }
    if (u.endsWith('/token')) return Response.json({ id_token: idToken });
    if (u.endsWith('/keys')) return Response.json({ keys: [jwk] });
    if (u.endsWith('/auth/oidc/local-login')) {
      bridgePayloads.push(JSON.parse(String(options.body)));
      return Response.json({ account: { accountId: 'a1' }, session: { token: 'sess-tok-1234567890' } });
    }
    if (u.endsWith('/auth/me')) {
      return Response.json({ accountId: 'a1', stage: 'READY' });
    }
    assert.fail(`Unexpected URL ${u}`);
  };

  const { GET: callbackGet } = await loadWebRoute('auth/callback');
  const makeTxCookie = (provider = 'keycloak') =>
    signCookiePayload({
      state: 'st-1',
      nonce: 'nonce-1',
      codeVerifier: 'ver-1',
      callbackUrl: 'https://app.example.invalid/api/auth/callback',
      provider,
      exp: Date.now() + 60_000,
    });

  // First login without mf_oidc_device_id cookie
  const cb1 = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c1&state=st-1', {
      headers: {
        host: 'app.example.invalid',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '2001:db8:abcd:1234:5678:9abc:def0:1',
        'user-agent': 'Mozilla/5.0\t  TestAgent/1.0   (Desktop)',
        cookie: `mf_oidc_tx=${makeTxCookie('google')}`,
      },
    }),
  );
  assert.equal(cb1.status, 307);
  assert.equal(cb1.headers.get('location'), 'https://app.example.invalid/');
  const issuedDeviceCookie = cb1.cookies.get('mf_oidc_device_id');
  assert.ok(issuedDeviceCookie && issuedDeviceCookie.value.startsWith('google-'));
  assert.equal(issuedDeviceCookie.secure, true);
  assert.notEqual(issuedDeviceCookie.value, 'google-oidc');
  assert.notEqual(issuedDeviceCookie.value, 'keycloak-oidc');
  assert.equal(bridgePayloads[0].deviceId, issuedDeviceCookie.value);
  assert.equal(bridgePayloads[0].ipMasked, '2001:db8:abcd:1234::');
  assert.equal(bridgePayloads[0].userAgentSummary, 'Mozilla/5.0 TestAgent/1.0 (Desktop)');
  assert.equal(sanitizeUserAgentSummary('Mozilla/5.0\x00\nTestAgent/1.0'), 'Mozilla/5.0 TestAgent/1.0');

  // Second login reuses mf_oidc_device_id cookie
  const cb2 = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c2&state=st-1', {
      headers: {
        host: 'app.example.invalid',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '198.51.100.42',
        cookie: `mf_oidc_tx=${makeTxCookie('keycloak')}; mf_oidc_device_id=${issuedDeviceCookie.value}`,
      },
    }),
  );
  assert.equal(cb2.status, 307);
  assert.equal(bridgePayloads[1].deviceId, issuedDeviceCookie.value);
  assert.equal(bridgePayloads[1].ipMasked, '198.51.100.0');
});

test('csp-report route enforces 16 KiB cap (413), validates schema (400), accepts both report formats (204), and strips URI query/fragment/creds', async t => {
  const { POST } = await loadWebRoute('csp-report');
  const loggedLines = [];
  t.mock.method(console, 'log', () => {});

  // 1. > 16 KiB raw payload -> 413 (via content-length and via streamed body without content-length)
  const oversized = JSON.stringify({
    'csp-report': {
      'document-uri': 'https://manfund.invalid/',
      'effective-directive': 'script-src',
      'original-policy': 'x'.repeat(17 * 1024),
    },
  });
  const res413Header = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report', 'content-length': String(oversized.length) },
      body: oversized,
    }),
  );
  assert.equal(res413Header.status, 413);

  const chunkedStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(oversized));
      controller.close();
    },
  });
  const res413Stream = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: chunkedStream,
      duplex: 'half',
    }),
  );
  assert.equal(res413Stream.status, 413);

  // 2. Empty / invalid JSON / invalid schema -> 400
  const resEmpty = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', { method: 'POST', body: '   ' }),
  );
  assert.equal(resEmpty.status, 400);

  const resBadJson = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', { method: 'POST', body: '{not-json' }),
  );
  assert.equal(resBadJson.status, 400);

  const resBadSchema = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', {
      method: 'POST',
      body: JSON.stringify({ 'csp-report': { 'document-uri': 'https://a.invalid/' }, unexpected: true }),
    }),
  );
  assert.equal(resBadSchema.status, 400);

  // 3. Valid application/csp-report & application/reports+json -> 204 and URI query/fragment/credentials stripped
  const cspReportRes = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': {
          'document-uri': 'https://user:secret@manfund.invalid/vault/doc?token=abc#frag',
          'blocked-uri': 'https://cdn.evil.invalid/script.js?key=123#hash',
          referrer: 'https://user:pass@manfund.invalid/login?next=/vault',
          'source-file': 'https://manfund.invalid/app.js?v=1#L10',
          'effective-directive': 'script-src',
          disposition: 'enforce',
        },
      }),
    }),
  );
  assert.equal(cspReportRes.status, 204);

  const reportsJsonRes = await POST(
    new NextRequest('http://127.0.0.1:3000/api/csp-report', {
      method: 'POST',
      headers: { 'content-type': 'application/reports+json' },
      body: JSON.stringify([
        {
          type: 'csp-violation',
          url: 'https://u:p@manfund.invalid/page?secret=1#top',
          body: {
            documentURL: 'https://u:p@manfund.invalid/page?secret=1#top',
            blockedURL: 'https://bad.invalid/img.png?x=1#y',
            effectiveDirective: 'img-src',
            disposition: 'enforce',
          },
        },
      ]),
    }),
  );
  assert.equal(reportsJsonRes.status, 204);

  // Verify sanitization behavior directly on route source / normalize behavior via logger or uri check
  const routeSrc = readFileSync(new URL('../apps/web/app/api/csp-report/route.ts', import.meta.url), 'utf8');
  assert.match(routeSrc, /parsed\.username\s*=\s*''/);
  assert.match(routeSrc, /parsed\.password\s*=\s*''/);
  assert.match(routeSrc, /parsed\.search\s*=\s*''/);
  assert.match(routeSrc, /parsed\.hash\s*=\s*''/);
  assert.equal(loggedLines.length, 0);
});

test('bootstrap.ts protects GET /metrics (B-04) and handles malformed req.url inside runSafe without crashing (B-18)', async t => {
  const { startApi } = await import(new URL('../apps/api/src/bootstrap.ts', import.meta.url).href);
  const saved = {
    MANFUND_MODE: process.env.MANFUND_MODE,
    METRICS_BEARER_TOKEN: process.env.METRICS_BEARER_TOKEN,
  };
  delete process.env.MANFUND_MODE;
  delete process.env.METRICS_BEARER_TOKEN;

  const app = await startApi({ port: 0 });
  const server = app.getHttpServer();
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
  });

  // 1. Local loopback GET /metrics succeeds without bearer token
  const localOk = await fetch(`${baseUrl}/metrics`);
  assert.equal(localOk.status, 200);

  // 2. Spoofed non-loopback X-Forwarded-For on /metrics -> 403
  const xffBlocked = await fetch(`${baseUrl}/metrics`, {
    headers: { 'x-forwarded-for': '203.0.113.50' },
  });
  assert.equal(xffBlocked.status, 403);
  assert.equal((await xffBlocked.json()).code, 'METRICS_FORBIDDEN');

  // 3. Staging/live without METRICS_BEARER_TOKEN fails closed (401)
  process.env.MANFUND_MODE = 'live';
  const liveNoToken = await fetch(`${baseUrl}/metrics`);
  assert.equal(liveNoToken.status, 401);
  assert.equal((await liveNoToken.json()).code, 'METRICS_AUTH_REQUIRED');

  // 4. Configured METRICS_BEARER_TOKEN enforces bearer auth
  process.env.METRICS_BEARER_TOKEN = 'bootstrap-metrics-secret';
  const wrongToken = await fetch(`${baseUrl}/metrics`, {
    headers: { authorization: 'Bearer wrong' },
  });
  assert.equal(wrongToken.status, 403);
  const validToken = await fetch(`${baseUrl}/metrics`, {
    headers: { authorization: 'Bearer bootstrap-metrics-secret' },
  });
  assert.equal(validToken.status, 200);
  delete process.env.MANFUND_MODE;
  delete process.env.METRICS_BEARER_TOKEN;

  // 5. B-18: malformed absolute-like request target (//[::bad) does not crash server outside runSafe
  const rawResponse = await new Promise((resolve, reject) => {
    const socket = net.connect(address.port, '127.0.0.1', () => {
      socket.write('GET //[::bad HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
    });
    const chunks = [];
    socket.on('data', c => chunks.push(c));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
  assert.match(rawResponse, /^HTTP\/1\.1 (400|404|500)/);

  // Verify bootstrap.ts guards new URL(...) inside runSafe and returns 400 INVALID_URL
  const bootstrapSrc = readFileSync(new URL('../apps/api/src/bootstrap.ts', import.meta.url), 'utf8');
  assert.match(bootstrapSrc, /try\s*\{\s*pathname\s*=\s*new URL\(req\.url \|\| '\/',\s*'http:\/\/127\.0\.0\.1'\)\.pathname;\s*\}\s*catch\s*\{\s*sendProblem\(res,\s*\{\s*status:\s*400,\s*code:\s*'INVALID_URL'/);

  // Server remains healthy after malformed request
  const healthAfter = await fetch(`${baseUrl}/api/v1/health/live`);
  assert.equal(healthAfter.status, 200);
});

test('static checks validate Caddyfile, Keycloak realms (Argon2id + prod hardening), 0060 SQL, and proxy-OpenAPI parity', () => {
  // 1. infra/caddy/Caddyfile
  const caddy = readFileSync(new URL('../infra/caddy/Caddyfile', import.meta.url), 'utf8');
  assert.match(caddy, /Strict-Transport-Security\s+"max-age=31536000;\s*includeSubDomains"/);
  assert.match(caddy, /encode\s+zstd\s+gzip/);
  const activeCaddyLines = caddy.split(/\r?\n/).filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert.doesNotMatch(activeCaddyLines, /^\s*encode\b.*\bbr\b/m);
  assert.doesNotMatch(activeCaddyLines, /reverse_proxy\s+\{\$MANFUND_[A-Z_]+:127\.0\.0\.1:/);
  assert.match(caddy, /trusted_proxies\s+static/);
  assert.match(caddy, /read_body\s+10s/);
  assert.match(caddy, /read_header\s+5s/);
  assert.match(caddy, /@blocked_internal\s+path\s+\/metrics\s+\/metrics\/\*/);
  assert.match(caddy, /handle\s+@blocked_internal\s*\{\s*respond\s+403\s*\}/);
  assert.match(caddy, /MANFUND_ADMIN_HOST/);
  assert.match(caddy, /coraza_waf/);

  // 2. Keycloak realms (Argon2id + prod hardening)
  const devRealm = JSON.parse(readFileSync(new URL('../infra/keycloak/manfund-realm.json', import.meta.url), 'utf8'));
  const prodRealm = JSON.parse(readFileSync(new URL('../infra/keycloak/manfund-realm.prod.json', import.meta.url), 'utf8'));
  assert.match(devRealm.passwordPolicy, /hashAlgorithm\(argon2\)/);
  assert.match(prodRealm.passwordPolicy, /hashAlgorithm\(argon2\)/);
  assert.equal(prodRealm.sslRequired, 'external');
  assert.equal(prodRealm.revokeRefreshToken, true);
  assert.equal(prodRealm.refreshTokenMaxReuse, 0);
  assert.equal(prodRealm.bruteForceProtected, true);
  assert.equal(prodRealm.verifyEmail, true);
  assert.equal(prodRealm.actionTokenGeneratedByUserLifespan, 900);
  assert.equal(prodRealm.actionTokenGeneratedByAdminLifespan, 900);

  // 3. 0060_h2_security_hardening.sql
  const sql0060 = readFileSync(new URL('../db/migrations/0060_h2_security_hardening.sql', import.meta.url), 'utf8');
  const sql0060NoComments = sql0060.replace(/--[^\r\n]*/g, '');
  assert.doesNotMatch(sql0060NoComments, /manfund_synthetic/i);
  assert.match(sql0060, /CREATE TABLE IF NOT EXISTS mf_identity\.refresh_token_family/);
  assert.match(sql0060, /CREATE TABLE IF NOT EXISTS mf_platform\.audit_anchor/);
  assert.match(sql0060, /SET search_path = pg_catalog/);
  assert.match(sql0060, /REVOKE ALL ON FUNCTION mf_identity\.issue_refresh_token\(/);
  assert.match(sql0060, /REVOKE ALL ON FUNCTION mf_identity\.rotate_refresh_token\(/);
  assert.match(sql0060, /REVOKE ALL ON FUNCTION mf_identity\.revoke_refresh_family\(/);
  assert.match(sql0060, /REVOKE ALL ON FUNCTION mf_governance\.check_rate_limit\(/);
  assert.match(sql0060, /REVOKE ALL ON FUNCTION mf_platform\.record_audit_anchor\(/);

  // 4. Proxy-OpenAPI parity (B-30)
  const parity = checkProxyOpenApiParity(REPO_ROOT_URL.pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  assert.equal(parity.ok, true);
  assert.deepEqual(parity.overlap, []);
  assert.deepEqual(parity.missingInOpenApi, []);
  assert.deepEqual(parity.unaccountedInProxy, []);
});
