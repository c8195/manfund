import assert from 'node:assert/strict';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import {
  checkBrowserCorsCsrf,
  createRequestLogger,
  normalizeErrorCode,
  resolveTraceId,
  runWithHttpContext,
  runWithPgIdempotency,
  sendApiResponse,
  sendProblem,
  sendPublicCacheableResponse,
} from './http-middleware.mjs';

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(payload) {
      this.body = payload;
    },
  };
}

test('resolveTraceId accepts safe inbound ID and regenerates unsafe ID', () => {
  assert.equal(resolveTraceId({ headers: { 'x-correlation-id': 'req_123.abc-4' } }), 'req_123.abc-4');
  const regen = resolveTraceId({ headers: { 'x-correlation-id': 'bad\r\ninjection' } });
  assert.match(regen, /^[0-9a-f-]{36}$/);
});

test('sendApiResponse formats 4xx/5xx as RFC 9457 problem+json preserving error field', () => {
  const res = mockRes();
  sendApiResponse(res, 403, { error: 'FORBIDDEN' }, { traceId: 'tr-1' });
  assert.equal(res.status, 403);
  assert.equal(res.headers['content-type'], 'application/problem+json; charset=utf-8');
  assert.equal(res.headers['x-correlation-id'], 'tr-1');
  const parsed = JSON.parse(res.body);
  assert.equal(parsed.type, 'https://manfund.invalid/problems/FORBIDDEN');
  assert.equal(parsed.code, 'FORBIDDEN');
  assert.equal(parsed.error, 'FORBIDDEN');
  assert.equal(parsed.status, 403);
  assert.equal(parsed.traceId, 'tr-1');
});

test('sendApiResponse leaves 2xx as application/json and sendProblem sanitizes code', () => {
  const ok = mockRes();
  sendApiResponse(ok, 200, { hello: 'world' }, { traceId: 'tr-2' });
  assert.equal(ok.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(JSON.parse(ok.body).hello, 'world');

  const bad = mockRes();
  sendProblem(bad, { status: 500, code: 'secret stack trace!', traceId: 'tr-3' });
  const parsed = JSON.parse(bad.body);
  assert.equal(parsed.code, 'INTERNAL_ERROR');
  assert.equal(normalizeErrorCode('OK_CODE_1'), 'OK_CODE_1');
});

test('createRequestLogger redacts secrets and bearer tokens', () => {
  const lines = [];
  const logger = createRequestLogger({ service: 'test', traceId: 'tr-log', sink: l => lines.push(l) });
  logger.log('error', 'api.fail', { authorization: 'Bearer abc.def', email: 'user@example.invalid', note: 'ok' });
  const record = JSON.parse(lines[0]);
  assert.equal(record.traceId, 'tr-log');
  assert.equal(record.data.authorization, '[REDACTED]');
  assert.equal(record.data.email, '[REDACTED]');
  assert.equal(record.data.note, 'ok');
});

test('checkBrowserCorsCsrf blocks cross-origin and missing CSRF cookie on mutations', () => {
  const deniedOrigin = checkBrowserCorsCsrf(
    { method: 'POST', headers: { origin: 'https://evil.invalid', cookie: 'mf_session=abc' } },
    { allowedOrigins: ['http://127.0.0.1:3000'] },
  );
  assert.equal(deniedOrigin.allowed, false);
  assert.equal(deniedOrigin.status, 403);

  const deniedCsrf = checkBrowserCorsCsrf(
    { method: 'POST', headers: { origin: 'http://127.0.0.1:3000', cookie: 'mf_session=abc; mf_csrf=tok1' } },
    { allowedOrigins: ['http://127.0.0.1:3000'] },
  );
  assert.equal(deniedCsrf.allowed, false);
  assert.equal(deniedCsrf.code, 'CSRF_TOKEN_INVALID');

  const allowed = checkBrowserCorsCsrf(
    { method: 'POST', headers: { origin: 'http://127.0.0.1:3000', cookie: 'mf_session=abc; mf_csrf=tok1', 'x-csrf-token': 'tok1' } },
    { allowedOrigins: ['http://127.0.0.1:3000'] },
  );
  assert.equal(allowed.allowed, true);
});

test('runWithPgIdempotency replays matching body and returns 409 on digest mismatch', async () => {
  const store = new Map();
  const pool = {
    async query(sql, params) {
      if (sql.includes('SELECT request_digest')) {
        const key = `${params[0]}::${params[1]}::${params[2]}`;
        return store.has(key) ? { rowCount: 1, rows: [store.get(key)] } : { rowCount: 0, rows: [] };
      }
      const key = `${params[0]}::${params[1]}::${params[2]}`;
      store.set(key, { request_digest: params[3], response_status: params[4], response_body: JSON.parse(params[5]) });
      return { rowCount: 1, rows: [] };
    },
  };

  let calls = 0;
  const run = async () => ({ status: 201, body: { created: ++calls } });

  const first = await runWithPgIdempotency(pool, { actorId: 'a1', route: 'offers/create', key: 'k1', body: { amount: 1 }, run });
  assert.equal(first.status, 201);
  assert.equal(first.replayed, false);
  assert.equal(calls, 1);

  const replay = await runWithPgIdempotency(pool, { actorId: 'a1', route: 'offers/create', key: 'k1', body: { amount: 1 }, run });
  assert.equal(replay.status, 201);
  assert.equal(replay.replayed, true);
  assert.equal(calls, 1);

  const conflict = await runWithPgIdempotency(pool, { actorId: 'a1', route: 'offers/create', key: 'k1', body: { amount: 2 }, run });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY');
});

test('public non-Vault/non-PII GETs emit weak ETag, 304 on If-None-Match, Cache-Control, Vary, and Brotli', () => {
  const bigPayload = {
    items: Array.from({ length: 40 }, (_, i) => ({
      id: `item-${i}`,
      title: `Film Opportunity ${i} — Cinematography & Production Design`,
    })),
  };

  // 1. JSON response via sendApiResponse + AsyncLocalStorage context
  const res1 = mockRes();
  const req1 = { method: 'GET', url: '/api/v1/opportunities/search?q=camera', headers: { 'accept-encoding': 'gzip, br' } };
  runWithHttpContext(req1, () => {
    sendApiResponse(res1, 200, bigPayload, { traceId: 'tr-pub-1' });
  });
  assert.equal(res1.status, 200);
  assert.match(res1.headers.etag, /^W\/"[0-9a-f]{24}"$/);
  assert.equal(res1.headers['cache-control'], 'public, max-age=30, stale-while-revalidate=60');
  assert.equal(res1.headers.vary, 'Accept-Encoding');
  assert.equal(res1.headers['content-encoding'], 'br');
  assert.equal(Buffer.isBuffer(res1.body), true);
  assert.deepEqual(JSON.parse(brotliDecompressSync(res1.body).toString('utf8')), bigPayload);

  // 2. Matching If-None-Match returns 304 Not Modified with empty body
  const res304 = mockRes();
  const req304 = {
    method: 'GET',
    url: '/api/v1/opportunities/search?q=camera',
    headers: { 'if-none-match': res1.headers.etag, 'accept-encoding': 'br' },
  };
  sendApiResponse(res304, 200, bigPayload, { traceId: 'tr-pub-2', req: req304 });
  assert.equal(res304.status, 304);
  assert.equal(res304.headers.etag, res1.headers.etag);
  assert.equal(res304.headers['cache-control'], 'public, max-age=30, stale-while-revalidate=60');
  assert.equal(res304.headers.vary, 'Accept-Encoding');
  assert.equal(res304.headers['content-encoding'], undefined);
  assert.equal(res304.body, undefined);

  // 3. sendPublicCacheableResponse handles raw RSS/XML and long-TTL taxonomy/OpenAPI routes
  const rssBody = `<rss><channel><item><title>${'A'.repeat(1200)}</title></item></channel></rss>`;
  const resRss = mockRes();
  sendPublicCacheableResponse(resRss, {
    status: 200,
    body: rssBody,
    contentType: 'application/rss+xml; charset=utf-8',
    traceId: 'tr-rss',
    req: { method: 'GET', url: '/api/v1/articles/feed.rss', headers: { 'accept-encoding': 'br' } },
  });
  assert.equal(resRss.status, 200);
  assert.equal(resRss.headers['content-encoding'], 'br');
  assert.match(resRss.headers.etag, /^W\/"[0-9a-f]{24}"$/);
  assert.equal(brotliDecompressSync(resRss.body).toString('utf8'), rssBody);

  const resTax = mockRes();
  sendPublicCacheableResponse(resTax, {
    status: 200,
    body: JSON.stringify({ departments: ['camera_dit'] }),
    contentType: 'application/json; charset=utf-8',
    traceId: 'tr-tax',
    req: { method: 'GET', url: '/api/v1/profile/taxonomy', headers: {} },
  });
  assert.equal(resTax.headers['cache-control'], 'public, max-age=300, stale-while-revalidate=600');
  assert.equal(resTax.headers['content-encoding'], undefined);
});

test('negative safety: Vault, auth, prodops, authenticated, and Set-Cookie responses NEVER cache or compress', () => {
  const bigSensitive = { secret: 'x'.repeat(2048) };

  // Denied route prefixes (even unauthenticated with Accept-Encoding: br)
  for (const url of [
    '/api/v1/engagements/docs/preview-page',
    '/api/v1/auth/me',
    '/api/v1/prodops/baseline?projectId=1',
    '/api/v1/media/preview',
    '/metrics',
  ]) {
    const res = mockRes();
    sendApiResponse(res, 200, bigSensitive, {
      traceId: 'tr-deny',
      req: { method: 'GET', url, headers: { 'accept-encoding': 'br', 'if-none-match': '*' } },
    });
    assert.equal(res.status, 200, `Expected 200 (never 304) for ${url}`);
    assert.equal(res.headers['cache-control'], 'no-store', `Expected no-store for ${url}`);
    assert.equal(res.headers.etag, undefined, `Expected no ETag for ${url}`);
    assert.equal(res.headers['content-encoding'], undefined, `Expected no Brotli for ${url}`);
  }

  // Allowlisted public route with Authorization header -> no-store, no ETag, no Brotli
  const resAuth = mockRes();
  sendApiResponse(resAuth, 200, bigSensitive, {
    traceId: 'tr-auth-hdr',
    req: {
      method: 'GET',
      url: '/api/v1/opportunities/search',
      headers: { authorization: 'Bearer tok123', 'accept-encoding': 'br', 'if-none-match': '*' },
    },
  });
  assert.equal(resAuth.status, 200);
  assert.equal(resAuth.headers['cache-control'], 'no-store');
  assert.equal(resAuth.headers.etag, undefined);
  assert.equal(resAuth.headers['content-encoding'], undefined);

  // Allowlisted public route with Cookie header -> no-store, no ETag, no Brotli
  const resCookie = mockRes();
  sendPublicCacheableResponse(resCookie, {
    status: 200,
    body: JSON.stringify(bigSensitive),
    traceId: 'tr-cookie-hdr',
    req: {
      method: 'GET',
      url: '/api/v1/discovery/trends',
      headers: { cookie: 'mf_session=secret', 'accept-encoding': 'br', 'if-none-match': '*' },
    },
  });
  assert.equal(resCookie.status, 200);
  assert.equal(resCookie.headers['cache-control'], 'no-store');
  assert.equal(resCookie.headers.etag, undefined);
  assert.equal(resCookie.headers['content-encoding'], undefined);

  // Allowlisted public route with Set-Cookie response header -> no-store, no ETag, no Brotli
  const resSetCookie = mockRes();
  sendApiResponse(resSetCookie, 200, bigSensitive, {
    traceId: 'tr-set-cookie',
    extraHeaders: { 'set-cookie': 'mf_anon=1; HttpOnly' },
    req: {
      method: 'GET',
      url: '/api/v1/marketplace/search',
      headers: { 'accept-encoding': 'br', 'if-none-match': '*' },
    },
  });
  assert.equal(resSetCookie.status, 200);
  assert.equal(resSetCookie.headers['cache-control'], 'no-store');
  assert.equal(resSetCookie.headers.etag, undefined);
  assert.equal(resSetCookie.headers['content-encoding'], undefined);
});

test('J07: sendApiResponse preserves legacy string status error codes as RFC 9457 code/error and titles 412', () => {
  const res = mockRes();
  sendApiResponse(res, 409, { status: 'HANDLE_RETIRED', handle: 'old' }, { traceId: 'tr-j07-1' });
  assert.equal(res.status, 409);
  assert.equal(res.headers['content-type'], 'application/problem+json; charset=utf-8');
  const parsed = JSON.parse(res.body);
  assert.equal(parsed.status, 409);
  assert.equal(parsed.code, 'HANDLE_RETIRED');
  assert.equal(parsed.error, 'HANDLE_RETIRED');
  assert.equal(parsed.type, 'https://manfund.invalid/problems/HANDLE_RETIRED');
  assert.equal(parsed.handle, 'old');

  const resLower = mockRes();
  sendApiResponse(resLower, 409, { status: 'not_a_code' }, { traceId: 'tr-j07-2' });
  const parsedLower = JSON.parse(resLower.body);
  assert.equal(parsedLower.code, 'REQUEST_FAILED');
  assert.equal(parsedLower.error, 'REQUEST_FAILED');

  const res412 = mockRes();
  sendApiResponse(res412, 412, { error: 'STALE_VERSION' }, { traceId: 'tr-j07-3' });
  const parsed412 = JSON.parse(res412.body);
  assert.equal(parsed412.status, 412);
  assert.equal(parsed412.title, 'Precondition failed');
  assert.equal(parsed412.code, 'STALE_VERSION');
});
