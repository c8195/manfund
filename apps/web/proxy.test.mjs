import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, ctx, next) {
    if (specifier === 'next/server') {
      return next('next/server.js', ctx);
    }
    if (specifier === './lib/onboarding-machine') {
      return next('./lib/onboarding-machine.ts', ctx);
    }
    if (specifier === '@/lib/proxy-body') {
      return next(new URL('./lib/proxy-body.ts', import.meta.url).href, ctx);
    }
    return next(specifier, ctx);
  },
});

const { NextRequest } = await import('next/server');
const proxyRoute = await import('./app/api/proxy/[...path]/route.ts');
const { proxy, config: proxyConfig } = await import('./proxy.ts');

const proxySource = readFileSync(new URL('./proxy.ts', import.meta.url), 'utf8');
const onboardingSource = readFileSync(new URL('./lib/onboarding-machine.ts', import.meta.url), 'utf8');
const nextConfigMod = await import('./next.config.mjs');

test('proxy.ts matcher covers every auth-required prefix from onboarding-machine.ts', () => {
  const matcherBlock = proxySource.match(/matcher:\s*\[([\s\S]*?)\]/);
  assert.ok(matcherBlock, 'proxy.ts must declare config.matcher array');
  const matcherEntries = new Set(
    [...matcherBlock[1].matchAll(/'([^']+)'/g)].map(m => m[1]),
  );

  for (const required of ['/engagements/:path*', '/offers/:path*', '/credits/:path*', '/prodops/:path*', '/bookmarks/:path*']) {
    assert.ok(matcherEntries.has(required), `proxy.ts missing matcher ${required}`);
  }

  const protectedBlock = onboardingSource.match(/PROTECTED_WORKSPACE_PREFIXES\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(protectedBlock, 'onboarding-machine.ts must declare PROTECTED_WORKSPACE_PREFIXES');
  const protectedPrefixes = [...protectedBlock[1].matchAll(/'(\/[^']+)'/g)].map(m => m[1]);
  assert.ok(protectedPrefixes.includes('/bookmarks'), 'onboarding-machine.ts must protect /bookmarks');
  for (const prefix of [...protectedPrefixes, '/onboarding', '/profile', '/settings']) {
    assert.ok(matcherEntries.has(`${prefix}/:path*`), `proxy.ts missing ${prefix}/:path*`);
  }

  // Public browse surfaces must stay excluded from edge auth redirect
  for (const pub of ['/marketplace/:path*', '/community/:path*', '/post/:path*', '/events/:path*', '/u/:path*']) {
    assert.ok(!matcherEntries.has(pub), `public prefix ${pub} must not be gated by proxy.ts`);
  }
});

test('next.config.mjs emits mandatory defensive HTTP security headers', async () => {
  const nextConfig = nextConfigMod.default;
  assert.equal(typeof nextConfig.headers, 'function');
  const rules = await nextConfig.headers();
  assert.ok(Array.isArray(rules) && rules.length > 0);
  const globalRule = rules.find(r => r.source === '/:path*');
  assert.ok(globalRule, 'global /:path* header rule required');
  const byKey = new Map(globalRule.headers.map(h => [h.key.toLowerCase(), h.value]));

  assert.match(byKey.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.match(byKey.get('content-security-policy') || '', /object-src 'none'/);
  assert.match(byKey.get('content-security-policy') || '', /script-src 'self'(?!.*'unsafe-inline')/);
  assert.match(byKey.get('content-security-policy') || '', /worker-src 'self'/);
  assert.match(byKey.get('content-security-policy') || '', /manifest-src 'self'/);
  assert.doesNotMatch(byKey.get('content-security-policy') || '', /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(byKey.get('content-security-policy') || '', /script-src[^;]*'unsafe-eval'/);
  assert.equal(byKey.get('x-frame-options'), 'DENY');
  assert.equal(byKey.get('x-content-type-options'), 'nosniff');
  assert.equal(byKey.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(byKey.get('permissions-policy') || '', /camera=\(\)/);

  const embedRule = rules.find(r => r.source === '/embed/:path*');
  assert.ok(embedRule, '/embed/:path* header rule required');
  const embedByKey = new Map(embedRule.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.match(embedByKey.get('content-security-policy') || '', /frame-ancestors 'self'/);
  assert.doesNotMatch(embedByKey.get('content-security-policy') || '', /script-src[^;]*'unsafe-inline'/);
  assert.equal(embedByKey.get('x-frame-options'), 'SAMEORIGIN');

  const swRule = rules.find(r => r.source === '/sw.js');
  assert.ok(swRule, '/sw.js header rule required');
  const swByKey = new Map(swRule.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.equal(swByKey.get('cache-control'), 'no-cache, no-store, must-revalidate');
  assert.equal(swByKey.get('service-worker-allowed'), '/');

  const manifestRule = rules.find(r => r.source === '/manifest.webmanifest');
  assert.ok(manifestRule, '/manifest.webmanifest header rule required');
  const manifestByKey = new Map(manifestRule.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.equal(manifestByKey.get('content-type'), 'application/manifest+json; charset=utf-8');
});

test('proxy() emits unique cryptographic per-request nonce CSP across public, embed, safelink, and protected routes', () => {
  assert.ok(
    proxyConfig.matcher.includes('/((?!api|_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|icon\\.svg|oembed|\\.well-known).*)'),
    'proxy.ts must include HTML catch-all matcher for strict nonce CSP',
  );

  // 1. Public route `/` gets unique per-request nonce CSP and forwarded x-nonce
  const res1 = proxy(new NextRequest('http://127.0.0.1:3000/'));
  const res2 = proxy(new NextRequest('http://127.0.0.1:3000/community'));
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  const csp1 = res1.headers.get('content-security-policy') || '';
  const csp2 = res2.headers.get('content-security-policy') || '';
  const m1 = csp1.match(/script-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/);
  const m2 = csp2.match(/script-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/);
  assert.ok(m1 && m1[1], `Missing nonce in CSP: ${csp1}`);
  assert.ok(m2 && m2[1], `Missing nonce in CSP: ${csp2}`);
  assert.notEqual(m1[1], m2[1], 'Nonces must be unique per request');
  assert.doesNotMatch(csp1, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp1, /script-src[^;]*'unsafe-eval'/);
  assert.match(csp1, /worker-src 'self'/);
  assert.match(csp1, /manifest-src 'self'/);
  assert.match(csp1, /frame-ancestors 'none'/);
  assert.equal(res1.headers.get('x-frame-options'), 'DENY');
  assert.equal(res1.headers.get('x-middleware-request-x-nonce'), m1[1]);
  assert.equal(res1.headers.get('x-middleware-request-content-security-policy'), csp1);

  // 2. /l/* SafeLink interstitial gets no-store + no-referrer + strict nonce CSP
  const safeRes = proxy(new NextRequest('http://127.0.0.1:3000/l/my-link'));
  assert.equal(safeRes.status, 200);
  assert.equal(safeRes.headers.get('cache-control'), 'no-store, max-age=0');
  assert.equal(safeRes.headers.get('referrer-policy'), 'no-referrer');
  assert.match(safeRes.headers.get('content-security-policy') || '', /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);

  // 3. /embed/* route gets frame-ancestors 'self' + X-Frame-Options: SAMEORIGIN + strict nonce CSP
  const embedRes = proxy(new NextRequest('http://127.0.0.1:3000/embed/post/123'));
  assert.equal(embedRes.status, 200);
  assert.match(embedRes.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
  assert.match(embedRes.headers.get('content-security-policy') || '', /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
  assert.equal(embedRes.headers.get('x-frame-options'), 'SAMEORIGIN');

  // 4. Unauthenticated protected route -> 307 redirect to /login?next=... with strict CSP
  const unauthRes = proxy(new NextRequest('http://127.0.0.1:3000/projects?tab=mine'));
  assert.equal(unauthRes.status, 307);
  const loc = new URL(unauthRes.headers.get('location') || '');
  assert.equal(loc.pathname + loc.search, '/login?next=%2Fprojects%3Ftab%3Dmine');
  assert.match(unauthRes.headers.get('content-security-policy') || '', /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);

  // 5. Authenticated protected route -> passes through with strict nonce CSP
  const authRes = proxy(new NextRequest('http://127.0.0.1:3000/projects', {
    headers: { cookie: 'mf_session=valid_session_cookie_1234' },
  }));
  assert.equal(authRes.status, 200);
  assert.match(authRes.headers.get('content-security-policy') || '', /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
});

test('proxy route enforces CSRF on cookie-auth unsubscribe without token while allowing RFC 8058 token POSTs cross-origin', async t => {
  const upstreamCalls = [];
  const mockBackend = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    upstreamCalls.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization || null,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, unsubscribed: true }));
  });
  await new Promise(resolve => mockBackend.listen(0, '127.0.0.1', resolve));
  const prevApiPort = process.env.API_PORT;
  process.env.API_PORT = String(mockBackend.address().port);
  t.after(async () => {
    if (prevApiPort === undefined) delete process.env.API_PORT;
    else process.env.API_PORT = prevApiPort;
    await new Promise(resolve => mockBackend.close(resolve));
  });

  const victimToken = randomBytes(24).toString('base64url');
  const victimCookie = `mf_session=${victimToken}`;
  const subUuid = randomUUID();

  // 1. Cross-origin POST on moderation/push/unsubscribe without token + victim cookie -> 403 CSRF_DENIED
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/push/unsubscribe', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.invalid',
        host: '127.0.0.1:3000',
        'content-type': 'application/x-www-form-urlencoded',
        cookie: victimCookie,
      },
      body: `List-Unsubscribe=One-Click&subscriptionId=${subUuid}`,
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'push', 'unsubscribe'] }) });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'CSRF_DENIED');
  }

  // 2. Cross-origin POST on moderation/email/unsubscribe without token + victim cookie -> 403 CSRF_DENIED
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/email/unsubscribe', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.invalid',
        host: '127.0.0.1:3000',
        'content-type': 'application/x-www-form-urlencoded',
        cookie: victimCookie,
      },
      body: 'List-Unsubscribe=One-Click',
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'email', 'unsubscribe'] }) });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'CSRF_DENIED');
  }

  // 3. Whitespace-only token + JSON body without valid token -> 403 CSRF_DENIED
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/push/unsubscribe?token=%20%20', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.invalid',
        host: '127.0.0.1:3000',
        'content-type': 'application/json',
        cookie: victimCookie,
      },
      body: JSON.stringify({ subscriptionId: subUuid, token: '   ' }),
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'push', 'unsubscribe'] }) });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'CSRF_DENIED');
  }

  // 4. Cross-origin RFC 8058 POST on moderation/push/unsubscribe?token=<valid> -> allowed through
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/push/unsubscribe?token=rfc8058_push_tok', {
      method: 'POST',
      headers: {
        origin: 'https://mail.example.invalid',
        host: '127.0.0.1:3000',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'List-Unsubscribe=One-Click',
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'push', 'unsubscribe'] }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).unsubscribed, true);
  }

  // 5. Cross-origin RFC 8058 POST on moderation/email/unsubscribe?token=<valid> -> allowed through
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/email/unsubscribe?token=rfc8058_email_tok', {
      method: 'POST',
      headers: {
        origin: 'https://mail.example.invalid',
        host: '127.0.0.1:3000',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'List-Unsubscribe=One-Click',
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'email', 'unsubscribe'] }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).unsubscribed, true);
  }

  // 6. Same-origin cookie-authenticated push unsubscribe by subscriptionId -> allowed through
  {
    const req = new NextRequest('http://127.0.0.1:3000/api/proxy/moderation/push/unsubscribe', {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:3000',
        host: '127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        cookie: victimCookie,
      },
      body: JSON.stringify({ subscriptionId: subUuid }),
    });
    const res = await proxyRoute.POST(req, { params: Promise.resolve({ path: ['moderation', 'push', 'unsubscribe'] }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).unsubscribed, true);
  }

  assert.equal(upstreamCalls.length, 3);
  assert.equal(upstreamCalls[0].url, '/api/v1/moderation/push/unsubscribe?token=rfc8058_push_tok');
  assert.equal(upstreamCalls[1].url, '/api/v1/moderation/email/unsubscribe?token=rfc8058_email_tok');
  assert.equal(upstreamCalls[2].authorization, `Bearer ${victimToken}`);
});

test('proxy() resists nonce/CSP header injection, enforces empty-cookie redirects, and excludes static/API paths', () => {
  // 1. Incoming x-nonce and CSP spoofing headers are overwritten unconditionally
  const spoofedRes = proxy(new NextRequest('http://127.0.0.1:3000/embed/post/123', {
    headers: {
      'x-nonce': 'attacker-forged-nonce',
      'content-security-policy': "script-src 'unsafe-inline' 'unsafe-eval' *",
    },
  }));
  assert.equal(spoofedRes.status, 200);
  const csp = spoofedRes.headers.get('content-security-policy') || '';
  assert.doesNotMatch(csp, /attacker-forged-nonce/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/);
  assert.notEqual(spoofedRes.headers.get('x-middleware-request-x-nonce'), 'attacker-forged-nonce');

  // 2. Empty mf_session cookie triggers 307 redirect on protected routes, including /articles/new vs public /articles
  assert.equal(proxy(new NextRequest('http://127.0.0.1:3000/articles')).status, 200);
  assert.equal(proxy(new NextRequest('http://127.0.0.1:3000/articles/essay-1')).status, 200);
  for (const protectedPath of ['/articles/new', '/articles/new/', '/vault', '/sandbox']) {
    const res = proxy(new NextRequest(`http://127.0.0.1:3000${protectedPath}`, {
      headers: { cookie: 'mf_session=' },
    }));
    assert.equal(res.status, 307, `Expected 307 for empty cookie on ${protectedPath}`);
  }

  // 3. Static/API/oembed/.well-known exclusions do not match proxyConfig.matcher
  const catchAllPattern = proxyConfig.matcher[proxyConfig.matcher.length - 1];
  const catchAllRegex = new RegExp(`^${catchAllPattern}$`);
  for (const excluded of ['/api/proxy/auth/me', '/_next/static/chunks/app.js', '/_next/image', '/favicon.ico', '/sw.js', '/manifest.webmanifest', '/icon.svg', '/oembed', '/.well-known/atproto-did']) {
    const explicitHit = proxyConfig.matcher.slice(0, -1).some((p) => {
      const prefix = p.replace('/:path*', '');
      return excluded === prefix || excluded.startsWith(`${prefix}/`);
    });
    assert.equal(explicitHit, false, `${excluded} should not match explicit protected matchers`);
    assert.equal(catchAllRegex.test(excluded), false, `${excluded} should be excluded by catch-all matcher`);
  }
});

test('proxy() and next.config.mjs emit CSP report-to/Reporting-Endpoints and trusted-HTTPS-only HSTS', async t => {
  const savedEnv = {
    TRUST_PROXY: process.env.TRUST_PROXY,
    MANFUND_TRUSTED_REVERSE_PROXY: process.env.MANFUND_TRUSTED_REVERSE_PROXY,
    MANFUND_ENABLE_HSTS: process.env.MANFUND_ENABLE_HSTS,
  };
  delete process.env.TRUST_PROXY;
  delete process.env.MANFUND_TRUSTED_REVERSE_PROXY;
  delete process.env.MANFUND_ENABLE_HSTS;
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // next.config.mjs global and embed CSP rules include report-to + report-uri + Reporting-Endpoints
  const rules = await nextConfigMod.default.headers();
  const globalRule = rules.find(r => r.source === '/:path*');
  const globalByKey = new Map(globalRule.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.equal(globalByKey.get('reporting-endpoints'), 'csp-endpoint="/api/csp-report"');
  assert.match(globalByKey.get('content-security-policy') || '', /report-uri \/api\/csp-report;\s*report-to csp-endpoint/);

  const embedRule = rules.find(r => r.source === '/embed/:path*');
  const embedByKey = new Map(embedRule.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.match(embedByKey.get('content-security-policy') || '', /report-uri \/api\/csp-report;\s*report-to csp-endpoint/);

  // 1. Plain HTTP and spoofed x-forwarded-proto without trusted proxy MUST NOT emit HSTS
  const httpRes = proxy(new NextRequest('http://127.0.0.1:3000/'));
  assert.equal(httpRes.headers.get('reporting-endpoints'), 'csp-endpoint="/api/csp-report"');
  assert.match(httpRes.headers.get('content-security-policy') || '', /report-uri \/api\/csp-report;\s*report-to csp-endpoint/);
  assert.equal(httpRes.headers.get('strict-transport-security'), null);

  const spoofRes = proxy(new NextRequest('http://manfund.example.invalid/', {
    headers: { host: 'manfund.example.invalid', 'x-forwarded-proto': 'https' },
  }));
  assert.equal(spoofRes.headers.get('strict-transport-security'), null);

  // 2. Direct https:// request emits Strict-Transport-Security
  const directHttpsRes = proxy(new NextRequest('https://manfund.example.invalid/'));
  assert.equal(directHttpsRes.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');

  // 3. Trusted reverse proxy (TRUST_PROXY=1 / MANFUND_TRUSTED_REVERSE_PROXY=1) + x-forwarded-proto: https emits HSTS
  process.env.TRUST_PROXY = '1';
  const trustedProxyRes = proxy(new NextRequest('http://127.0.0.1:3000/', {
    headers: { host: 'manfund.example.invalid', 'x-forwarded-proto': 'https' },
  }));
  assert.equal(trustedProxyRes.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  delete process.env.TRUST_PROXY;

  // 4. Explicit MANFUND_ENABLE_HSTS=1 emits HSTS even on HTTP proxy responses
  process.env.MANFUND_ENABLE_HSTS = '1';
  const forcedHstsRes = proxy(new NextRequest('http://127.0.0.1:3000/'));
  assert.equal(forcedHstsRes.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
});

test('CSP tightens frame-src to self/blob (no data:) and resumeScreen preserves validated /vault SEB params', async () => {
  const { proxy } = await import('./proxy.ts');
  const nextConfig = (await import('./next.config.mjs')).default;
  const { resumeScreen } = await import('./lib/oidc-server.ts');

  const res = proxy(new NextRequest('http://127.0.0.1:3000/vault'));
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-src 'self' blob:/);
  assert.doesNotMatch(csp, /frame-src[^;]*data:/);

  const headerRules = await nextConfig.headers();
  for (const rule of headerRules) {
    const ruleCsp = rule.headers.find(h => h.key.toLowerCase() === 'content-security-policy')?.value || '';
    if (ruleCsp) {
      assert.match(ruleCsp, /frame-src 'self' blob:/);
      assert.doesNotMatch(ruleCsp, /frame-src[^;]*data:/);
    }
  }

  const uuid = '11111111-1111-4111-8111-111111111111';
  assert.equal(
    resumeScreen(`/vault?project=${uuid}&seb=1&step=manage&evil=drop`),
    `/vault?project=${uuid}&seb=1&step=manage`,
  );
  assert.equal(resumeScreen('/vault?project=not-a-uuid&seb=2&step=admin'), '/vault');
});
