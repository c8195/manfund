import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { checkRepoOpenApiDrift } from '../../tools/check-openapi-drift.mjs';
import { checkProxyOpenApiParity } from '../../tools/check-proxy-openapi-parity.mjs';
import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { runWithHttpContext } from '../platform/http-middleware.mjs';
import { M8_MODERATION_ROUTES } from './moderation.mjs';
import { createModerationHttpHandler } from './moderation-http.mjs';
import { postgresModeration } from './postgres-moderation.mjs';

const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const nextServerHref = pathToFileURL(webRequire.resolve('next/server')).href;
const { NextRequest } = await import(nextServerHref);

registerHooks({
  resolve(specifier, ctx, next) {
    if (ctx.parentURL && ctx.parentURL.includes('/apps/api/src/')) {
      if (specifier === './app.module') {
        return next(new URL('../../apps/api/src/app.module.ts', import.meta.url).href, ctx);
      }
      if (specifier.startsWith('@nestjs/')) {
        return next(pathToFileURL(apiRequire.resolve(specifier)).href, ctx);
      }
    }
    if (ctx.parentURL && ctx.parentURL.includes('/apps/web/')) {
      if (specifier === 'next/server') {
        return next(nextServerHref, ctx);
      }
      if (specifier === '@/lib/proxy-body') {
        return next(new URL('../../apps/web/lib/proxy-body.ts', import.meta.url).href, ctx);
      }
    }
    return next(specifier, ctx);
  },
  load(url, ctx, next) {
    if (url.endsWith('/apps/api/src/app.module.ts') || url.endsWith('/apps/api/src/bootstrap.ts')) {
      const source = readFileSync(new URL(url), 'utf8');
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

async function loadWebAuthRoute(relPath) {
  const source = readFileSync(new URL(`../../apps/web/app/api/${relPath}/route.ts`, import.meta.url), 'utf8');
  const js = ts
    .transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText
    .replaceAll("'next/server'", JSON.stringify(nextServerHref))
    .replace(/from ['"][.\/]+packages\/identity\/provider-mfa\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../identity/provider-mfa.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/identity\/provider-recovery\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../identity/provider-recovery.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/platform\/http-middleware\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../platform/http-middleware.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/platform\/service-discovery\.mjs['"]/g, 'from ' + JSON.stringify(new URL('../platform/service-discovery.mjs', import.meta.url).href))
    .replace(/from ['"][.\/]+lib\/oidc-server['"]/g, 'from ' + JSON.stringify(new URL('../../apps/web/lib/oidc-server.ts', import.meta.url).href));
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

function createDlqMockPool({
  actorId = '11111111-1111-4111-8111-111111111111',
  isOperator = true,
  hasMfa = true,
  onSql = null,
} = {}) {
  const queries = [];
  const pool = {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (typeof onSql === 'function') {
            const override = await onSql(sql, params);
            if (override !== undefined) return override;
          }
          if (sql.includes('mf_engagements.require_active_actor')) {
            return { rows: [{ account_id: actorId }] };
          }
          if (sql.includes('mf_identity.is_governance_operator')) {
            return { rows: [{ ok: isOperator }] };
          }
          if (sql.includes('mf_identity.mfa_assertion')) {
            return { rows: [{ ok: hasMfa }] };
          }
          if (sql.includes('mf_platform.get_worker_health_summary')) {
            return {
              rows: [{
                res: {
                  actorId,
                  workers: [{ workerId: 'w-1', lane: 'all', status: 'READY', stale: false }],
                  dlqCounts: { dead: 2, replayed: 1, discarded: 0 },
                  queueCounts: { queued: 3, processing: 1, completed: 10, dead: 2 },
                  outboxCounts: { pending: 0, processing: 0, sent: 5, poison: 0 },
                },
              }],
            };
          }
          if (sql.includes('mf_platform.list_worker_dlq')) {
            return {
              rows: [{
                res: {
                  actorId,
                  items: [{ id: '22222222-2222-4222-8222-222222222222', lane: params[2] || 'critical', status: params[1] || 'DEAD' }],
                  count: 1,
                },
              }],
            };
          }
          if (sql.includes('mf_platform.replay_worker_dlq')) {
            return {
              rows: [{
                res: {
                  ok: true,
                  replayed: true,
                  dlq: { id: params[1], status: 'REPLAYED' },
                  requeuedJobId: null,
                },
              }],
            };
          }
          if (sql.includes('mf_platform.discard_worker_dlq')) {
            return {
              rows: [{
                res: {
                  ok: true,
                  discarded: true,
                  dlq: { id: params[1], status: 'DISCARDED' },
                },
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  return pool;
}

test('M4 Unified DLQ Admin API enforces 401/403/404/409/405 and dispatches all 4 worker routes cleanly', async t => {
  for (const r of ['worker/health', 'worker/dlq', 'worker/dlq/replay', 'worker/dlq/discard']) {
    assert.equal(M8_MODERATION_ROUTES.has(r), true, `Missing route ${r}`);
  }

  const dlqId = randomUUID();
  const validToken = 'gov_operator_token_12345678';

  // 1. Unauthenticated -> 401 across all 4 routes
  const unauthPool = createDlqMockPool();
  for (const [route, method, body] of [
    ['worker/health', 'GET', {}],
    ['worker/dlq', 'GET', {}],
    ['worker/dlq/replay', 'POST', { dlqId }],
    ['worker/dlq/discard', 'POST', { dlqId, reason: 'duplicate' }],
  ]) {
    const [status, data] = await postgresModeration(unauthPool, { route, method, body });
    assert.equal(status, 401, `${method} ${route} must require auth`);
    assert.equal(data.error, 'UNAUTHORIZED');
  }

  // 2. Non-governance operator -> 403 PRIVILEGED_CAPABILITY_REQUIRED
  const nonOpPool = createDlqMockPool({ isOperator: false, hasMfa: true });
  for (const [route, method, body] of [
    ['worker/health', 'GET', {}],
    ['worker/dlq', 'GET', {}],
    ['worker/dlq/replay', 'POST', { dlqId }],
    ['worker/dlq/discard', 'POST', { dlqId, reason: 'duplicate' }],
  ]) {
    const [status, data] = await postgresModeration(nonOpPool, { route, method, body, token: validToken });
    assert.equal(status, 403);
    assert.equal(data.error, 'PRIVILEGED_CAPABILITY_REQUIRED');
  }

  // 3. Governance operator without fresh MFA -> 403 MFA_STEP_UP_REQUIRED
  const noMfaPool = createDlqMockPool({ isOperator: true, hasMfa: false });
  for (const [route, method, body] of [
    ['worker/health', 'GET', {}],
    ['worker/dlq', 'GET', {}],
    ['worker/dlq/replay', 'POST', { dlqId }],
    ['worker/dlq/discard', 'POST', { dlqId, reason: 'duplicate' }],
  ]) {
    const [status, data] = await postgresModeration(noMfaPool, { route, method, body, token: validToken });
    assert.equal(status, 403);
    assert.equal(data.error, 'MFA_STEP_UP_REQUIRED');
  }

  // 4. 404 DLQ_ENTRY_NOT_FOUND & 409 DLQ_STATE_CONFLICT / MEDIA_QUARANTINE_EXPIRED
  const conflictPool = createDlqMockPool({
    onSql(sql) {
      if (sql.includes('mf_platform.replay_worker_dlq')) {
        throw Object.assign(new Error('DLQ_ENTRY_NOT_FOUND'), { code: 'P0001' });
      }
      if (sql.includes('mf_platform.discard_worker_dlq')) {
        throw Object.assign(new Error('DLQ_STATE_CONFLICT'), { code: '23P01' });
      }
      return undefined;
    },
  });
  assert.deepEqual(
    await postgresModeration(conflictPool, { route: 'worker/dlq/replay', method: 'POST', token: validToken, body: { dlqId } }),
    [404, { error: 'DLQ_ENTRY_NOT_FOUND' }],
  );
  assert.deepEqual(
    await postgresModeration(conflictPool, { route: 'worker/dlq/discard', method: 'POST', token: validToken, body: { dlqId, reason: 'test' } }),
    [409, { error: 'DLQ_STATE_CONFLICT' }],
  );

  const expiredMediaPool = createDlqMockPool({
    onSql(sql) {
      if (sql.includes('mf_platform.replay_worker_dlq')) {
        throw Object.assign(new Error('MEDIA_QUARANTINE_EXPIRED'), { code: '23P01' });
      }
      return undefined;
    },
  });
  assert.deepEqual(
    await postgresModeration(expiredMediaPool, { route: 'worker/dlq/replay', method: 'POST', token: validToken, body: { dlqId } }),
    [409, { error: 'MEDIA_QUARANTINE_EXPIRED' }],
  );

  // 5. Validation errors -> 400
  const okPool = createDlqMockPool();
  assert.equal(
    (await postgresModeration(okPool, { route: 'worker/dlq', method: 'GET', token: validToken, params: { status: 'BOGUS' } }))[0],
    400,
  );
  assert.equal(
    (await postgresModeration(okPool, { route: 'worker/dlq', method: 'GET', token: validToken, params: { lane: 'unknown' } }))[0],
    400,
  );
  assert.equal(
    (await postgresModeration(okPool, { route: 'worker/dlq/replay', method: 'POST', token: validToken, body: { dlqId: 'bad-uuid' } }))[0],
    400,
  );

  // 6. HTTP handler happy paths + 405 method enforcement + SQL parameter order check
  const srv = createHttpServer(createModerationHttpHandler({ authPool: okPool }));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const base = `http://127.0.0.1:${srv.address().port}`;

  assert.equal((await fetch(`${base}/api/v1/moderation/worker/health`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/moderation/worker/dlq`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/moderation/worker/dlq/replay`, { method: 'GET' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/moderation/worker/dlq/discard`, { method: 'GET' })).status, 405);

  const authHeaders = { authorization: `Bearer ${validToken}`, 'content-type': 'application/json' };
  const healthRes = await fetch(`${base}/api/v1/moderation/worker/health`, { headers: authHeaders });
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.dlqCounts.dead, 2);

  const listRes = await fetch(`${base}/api/v1/moderation/worker/dlq?status=DEAD&lane=critical&limit=25`, { headers: authHeaders });
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.count, 1);
  const listSqlCall = okPool.queries.find(q => q.sql.includes('mf_platform.list_worker_dlq'));
  assert.ok(listSqlCall);
  assert.equal(listSqlCall.params[1], 'DEAD');
  assert.equal(listSqlCall.params[2], 'critical');
  assert.equal(listSqlCall.params[3], 25);

  const replayRes = await fetch(`${base}/api/v1/moderation/worker/dlq/replay`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ dlqId }),
  });
  assert.equal(replayRes.status, 200);
  assert.equal((await replayRes.json()).replayed, true);

  const discardRes = await fetch(`${base}/api/v1/moderation/worker/dlq/discard`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ dlqId, reason: 'obsolete payload' }),
  });
  assert.equal(discardRes.status, 200);
  assert.equal((await discardRes.json()).discarded, true);
});

test('M4 OpenAPI/Proxy/Web-Client parity & proxy service discovery preserve localhost/127.0.0.1 WS/SSE origin', async t => {
  const drift = checkRepoOpenApiDrift();
  assert.equal(drift.ok, true, `OpenAPI drift: ${JSON.stringify(drift.missingInOpenApi)}`);

  const parity = checkProxyOpenApiParity();
  assert.equal(parity.ok, true, `Proxy-OpenAPI parity failed: ${JSON.stringify(parity)}`);

  const generatedSrc = readFileSync(new URL('../../apps/web/lib/generated-api.ts', import.meta.url), 'utf8');
  for (const methodName of ['getWorkerHealth', 'getWorkerDlq', 'postWorkerDlqReplay', 'postWorkerDlqDiscard']) {
    assert.ok(generatedSrc.includes(methodName), `Missing ${methodName} in generated-api.ts`);
  }

  // Proxy honors API_INTERNAL_URL via resolveServiceUrl('api') and preserves localhost vs 127.0.0.1 WS/SSE origin
  const upstreamCalls = [];
  const mockApi = createHttpServer((req, res) => {
    upstreamCalls.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ticket: 'rt-1', wsPath: '/api/v1/realtime/ws', ssePath: '/api/v1/realtime/stream' }));
  });
  await new Promise(resolve => mockApi.listen(0, '127.0.0.1', resolve));
  const savedEnv = {
    API_INTERNAL_URL: process.env.API_INTERNAL_URL,
    PUBLIC_REALTIME_ORIGIN: process.env.PUBLIC_REALTIME_ORIGIN,
    REALTIME_PORT: process.env.REALTIME_PORT,
  };
  process.env.API_INTERNAL_URL = `http://127.0.0.1:${mockApi.address().port}`;
  delete process.env.PUBLIC_REALTIME_ORIGIN;
  process.env.REALTIME_PORT = '3456';
  t.after(async () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise(resolve => mockApi.close(resolve));
  });

  const proxyRoute = await import('../../apps/web/app/api/proxy/[...path]/route.ts');

  const rtLocalhost = await proxyRoute.POST(
    new NextRequest('http://localhost:3000/api/proxy/superset/realtime/ticket', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000', authorization: 'Bearer tok_1234567890123456' },
      body: '{}',
    }),
    { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
  );
  assert.equal(rtLocalhost.status, 200);
  const rtLocalJson = await rtLocalhost.json();
  assert.equal(rtLocalJson.wsUrl, 'ws://localhost:3456/api/v1/realtime/ws');
  assert.equal(rtLocalJson.sseUrl, 'http://localhost:3456/api/v1/realtime/stream');

  const loopbackReq = new NextRequest('http://127.0.0.1:3000/api/proxy/superset/realtime/ticket', {
    method: 'POST',
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', authorization: 'Bearer tok_1234567890123456' },
    body: '{}',
  });
  loopbackReq.nextUrl.hostname = '127.0.0.1';
  const rtLoopback = await proxyRoute.POST(
    loopbackReq,
    { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
  );
  const rtLoopbackJson = await rtLoopback.json();
  assert.equal(rtLoopbackJson.wsUrl, 'ws://127.0.0.1:3456/api/v1/realtime/ws');
  assert.equal(rtLoopbackJson.sseUrl, 'http://127.0.0.1:3456/api/v1/realtime/stream');
  assert.equal(upstreamCalls.length, 2);
  assert.equal(upstreamCalls[0].url, '/api/v1/superset/realtime/ticket');
});

test('M4 API read-replica pool proxy routes safe GETs to readPool, connect/mutations/denied to primary, and falls back on 25006', async t => {
  const { createAuthPoolProxy, startApi } = await import(new URL('../../apps/api/src/bootstrap.ts', import.meta.url).href);

  const primaryQueries = [];
  const primaryConnects = [];
  const readQueries = [];
  let failNextReadWith = null;

  const primaryPool = {
    async query(sql, params) {
      primaryQueries.push({ sql, params });
      return { rowCount: 1, rows: [{ source: 'primary', sql }] };
    },
    async connect() {
      primaryConnects.push(Date.now());
      return {
        async query(sql, params) {
          primaryQueries.push({ sql, params, viaConnect: true });
          return { rowCount: 1, rows: [{ source: 'primary-connect' }] };
        },
        release() {},
      };
    },
    async end() {},
    on() {},
    removeListener() {},
  };

  const readPool = {
    async query(sql, params) {
      if (failNextReadWith) {
        const err = failNextReadWith;
        failNextReadWith = null;
        throw err;
      }
      readQueries.push({ sql, params });
      return { rowCount: 1, rows: [{ source: 'read', sql }] };
    },
    async end() {},
    on() {},
    removeListener() {},
  };

  const breaker = new CircuitBreaker({
    name: 'test-read-replica',
    failureThreshold: 2,
    volumeThreshold: 2,
    errorThresholdPercentage: 50,
    resetTimeoutMs: 5_000,
  });

  const proxyPool = await createAuthPoolProxy({ primaryPool, readPool, breaker });

  // 1. Safe non-Vault GET -> routes to readPool
  const safeRes = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/discovery/trends?limit=10' },
    () => proxyPool.query('SELECT 1 AS ok', [10]),
  );
  assert.equal(safeRes.rows[0].source, 'read');
  assert.equal(readQueries.length, 1);

  // 2. QueryConfig object { text, values } on safe GET -> routes to readPool without conflict
  const cfgRes = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/opportunities/search?q=gaffer' },
    () => proxyPool.query({ text: 'SELECT $1::text AS q', values: ['gaffer'] }),
  );
  assert.equal(cfgRes.rows[0].source, 'read');
  assert.equal(readQueries.length, 2);

  // 3. Denied Vault/auth prefix -> routes to primaryPool
  const vaultRes = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/engagements/vault/123' },
    () => proxyPool.query('SELECT 2', []),
  );
  assert.equal(vaultRes.rows[0].source, 'primary');

  // 4. POST mutation on safe prefix -> routes to primaryPool
  const postRes = await runWithHttpContext(
    { method: 'POST', url: '/api/v1/discovery/trends' },
    () => proxyPool.query('INSERT INTO t VALUES (1)', []),
  );
  assert.equal(postRes.rows[0].source, 'primary');

  // 5. connect() always uses primaryPool
  const client = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/discovery/trends' },
    () => proxyPool.connect(),
  );
  const connRes = await client.query('SELECT 3', []);
  assert.equal(connRes.rows[0].source, 'primary-connect');
  assert.equal(primaryConnects.length, 1);

  // 6. 25006 read_only_sql_transaction falls back transparently to primaryPool
  failNextReadWith = Object.assign(new Error('cannot execute UPDATE in a read-only transaction'), { code: '25006' });
  const fallback25006 = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/articles/list' },
    () => proxyPool.query('UPDATE x SET y = 1', []),
  );
  assert.equal(fallback25006.rows[0].source, 'primary');

  // 7. Second transient replica failure opens breaker; subsequent safe GET skips readPool cleanly
  failNextReadWith = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
  const fallbackReset = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/events/list' },
    () => proxyPool.query('SELECT 4', []),
  );
  assert.equal(fallbackReset.rows[0].source, 'primary');
  assert.equal(breaker.state, 'OPEN');

  const shortCircuited = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/discovery/trends' },
    () => proxyPool.query('SELECT 5', []),
  );
  assert.equal(shortCircuited.rows[0].source, 'primary');
  assert.equal(readQueries.length, 2);

  // 8. Backward compatibility of startApi({ port: 0, authPool, readPool })
  const app = await startApi({ port: 0, authPool: primaryPool, readPool });
  t.after(() => app.close());
  const port = app.getHttpServer().address().port;
  const liveRes = await fetch(`http://127.0.0.1:${port}/api/v1/health/live`);
  assert.equal(liveRes.status, 200);
});

test('M4 OIDC resilience retries discovery/jwks/revoke (never token_endpoint) and honors service discovery', async t => {
  const {
    executeOidcLogout,
    getOidcConfig,
    resetOidcCircuitBreakers,
    signCookiePayload,
  } = await import(new URL('../../apps/web/lib/oidc-server.ts', import.meta.url).href);

  const savedEnv = {
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_HOST: process.env.OIDC_HOST,
    OIDC_PORT: process.env.OIDC_PORT,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
    API_INTERNAL_URL: process.env.API_INTERNAL_URL,
  };
  delete process.env.OIDC_ISSUER;
  process.env.OIDC_HOST = '127.0.0.1';
  process.env.OIDC_PORT = '19080';
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  process.env.OIDC_BRIDGE_SECRET = 'synthetic-m4-secret';
  process.env.API_INTERNAL_URL = 'http://127.0.0.1:4123';
  resetOidcCircuitBreakers();

  t.after(() => {
    resetOidcCircuitBreakers();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const cfg = getOidcConfig();
  assert.equal(cfg.issuer, 'http://127.0.0.1:19080/realms/manfund');

  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'm4-kid' };
  const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', kid: jwk.kid })).toString('base64url');
  const pay = Buffer.from(JSON.stringify({
    iss: cfg.issuer,
    aud: 'manfund-web',
    sub: 'oidc-m4-user',
    nonce: 'nonce-m4',
    exp: Math.floor(Date.now() / 1000) + 3600,
    email: 'm4@example.invalid',
    email_verified: true,
  })).toString('base64url');
  const idToken = `${hdr}.${pay}.${sign('RSA-SHA256', Buffer.from(`${hdr}.${pay}`), privateKey).toString('base64url')}`;

  const counts = { discovery: 0, token: 0, jwks: 0, bridge: 0, me: 0, upload: 0 };
  let failToken = false;

  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u === `${cfg.issuer}/.well-known/openid-configuration`) {
      counts.discovery += 1;
      if (counts.discovery === 1) {
        return new Response('unavailable', { status: 503 });
      }
      return Response.json({ token_endpoint: `${cfg.issuer}/token`, jwks_uri: `${cfg.issuer}/keys` });
    }
    if (u === `${cfg.issuer}/token`) {
      counts.token += 1;
      if (failToken) {
        return new Response('token down', { status: 503 });
      }
      return Response.json({ id_token: idToken });
    }
    if (u === `${cfg.issuer}/keys`) {
      counts.jwks += 1;
      if (counts.jwks === 1) {
        throw Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });
      }
      return Response.json({ keys: [jwk] });
    }
    if (u === 'http://127.0.0.1:4123/api/v1/auth/oidc/local-login') {
      counts.bridge += 1;
      return Response.json({ account: { accountId: 'a1' }, session: { token: 'sess_m4_1234567890' } });
    }
    if (u === 'http://127.0.0.1:4123/api/v1/auth/me') {
      counts.me += 1;
      return Response.json({ accountId: 'a1', stage: 'READY' });
    }
    if (u === 'http://127.0.0.1:4123/api/v1/profile/portfolio') {
      counts.upload += 1;
      return Response.json({ ok: true, id: 'port-1' }, { status: 201 });
    }
    assert.fail(`Unexpected URL ${u}`);
  });

  // 1. oidc/start retries discovery 503 -> 200
  const { GET: startGet } = await loadWebAuthRoute('auth/oidc/start');
  const startRes = await startGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider=keycloak', {
      headers: { host: '127.0.0.1:3000' },
    }),
  );
  assert.equal(startRes.status, 307);
  assert.equal(counts.discovery, 2);

  // 2. auth/callback retries discovery & jwks and calls API_INTERNAL_URL
  counts.discovery = 0;
  const { GET: callbackGet } = await loadWebAuthRoute('auth/callback');
  const txCookie = signCookiePayload({
    state: 'st-m4',
    nonce: 'nonce-m4',
    codeVerifier: 'ver-m4',
    callbackUrl: 'http://127.0.0.1:3000/api/auth/callback',
    provider: 'keycloak',
    exp: Date.now() + 60_000,
  });
  const cbRes = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c1&state=st-m4', {
      headers: { host: '127.0.0.1:3000', cookie: `mf_oidc_tx=${txCookie}` },
    }),
  );
  assert.equal(cbRes.status, 307);
  assert.equal(cbRes.headers.get('location'), 'http://127.0.0.1:3000/');
  assert.equal(counts.discovery, 2);
  assert.equal(counts.jwks, 2);
  assert.equal(counts.token, 1);
  assert.equal(counts.bridge, 1);
  assert.equal(counts.me, 1);

  // 3. token_endpoint is NEVER retried on 503
  failToken = true;
  counts.token = 0;
  const cbFailToken = await callbackGet(
    new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=c2&state=st-m4', {
      headers: { host: '127.0.0.1:3000', cookie: `mf_oidc_tx=${txCookie}` },
    }),
  );
  assert.match(cbFailToken.headers.get('location') || '', /oidc_error=token_exchange_failed/);
  assert.equal(counts.token, 1, 'token_endpoint must never be retried');

  // 4. executeOidcLogout retries /session/revoke and uses resolveServiceUrl('api')
  let revokeAttempts = 0;
  const logoutRes = await executeOidcLogout(
    new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        cookie: 'mf_session=valid_session_token_1234567890',
      },
    }),
    {
      fetchImpl: async (url) => {
        assert.equal(url, 'http://127.0.0.1:4123/api/v1/auth/session/revoke');
        revokeAttempts += 1;
        if (revokeAttempts === 1) return new Response('retry', { status: 503 });
        return Response.json({ revoked: true });
      },
    },
  );
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.body.dbRevoked, true);
  assert.equal(revokeAttempts, 2);

  // 5. /api/upload uses resolveServiceUrl('api')
  const { POST: uploadPost } = await loadWebAuthRoute('upload');
  const form = new FormData();
  form.set('title', 'Portfolio Frame');
  form.set('rightsDeclared', 'true');
  const uploadRes = await uploadPost(
    new NextRequest('http://127.0.0.1:3000/api/upload', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        authorization: 'Bearer tok_1234567890123456',
      },
      body: form,
    }),
  );
  assert.equal(uploadRes.status, 201);
  assert.equal(counts.upload, 1);
});

test('M4 regression: createAuthPoolProxy preserves query params so ?token= and ?mutate= route to primaryPool', async () => {
  const { createAuthPoolProxy } = await import(new URL('../../apps/api/src/bootstrap.ts', import.meta.url).href);

  const primaryPool = {
    async query(sql, params) {
      return { rowCount: 1, rows: [{ source: 'primary', sql, params }] };
    },
    async connect() {
      return { async query() { return { rowCount: 1, rows: [] }; }, release() {} };
    },
    async end() {},
    on() {},
    removeListener() {},
  };

  const readPool = {
    async query(sql, params) {
      return { rowCount: 1, rows: [{ source: 'read', sql, params }] };
    },
    async end() {},
    on() {},
    removeListener() {},
  };

  const proxyPool = await createAuthPoolProxy({ primaryPool, readPool });

  const tokenRes = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/discovery/trends?token=secret-tok' },
    () => proxyPool.query('SELECT 1', []),
  );
  assert.equal(tokenRes.rows[0].source, 'primary', 'GET with ?token= must not hit readPool');

  const mutateRes = await runWithHttpContext(
    { method: 'GET', url: '/api/v1/discovery/trends?mutate=1' },
    () => proxyPool.query('SELECT 1', []),
  );
  assert.equal(mutateRes.rows[0].source, 'primary', 'GET with ?mutate= must not hit readPool');
});
