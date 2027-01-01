import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  extractOpenApiNormalizedPaths,
  extractProxyAllowedPaths,
} from '../../../tools/check-openapi-drift.mjs';
import {
  apiClient,
  apiFetch,
  apiFetchBinary,
  apiFetchNoContent,
  apiGet,
  apiGetBinary,
  apiPost,
  apiPostNoContent,
  appendQueryString,
  formatApiError,
  OPENAPI_OPERATIONS,
  reconcileUncertainWrite,
} from './api.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('formatApiError maps known error codes, HTTP statuses, and unknown fallbacks', () => {
  assert.match(formatApiError('SESSION_REQUIRED'), /session expired/i);
  assert.match(formatApiError('CSRF_DENIED'), /cross-origin/i);
  assert.match(formatApiError('ADR_012_DISABLED'), /disabled/i);
  assert.match(formatApiError(undefined, 401), /session expired/i);
  assert.match(formatApiError(undefined, 403), /permission/i);
  assert.match(formatApiError(undefined, 503), /unreachable/i);
  assert.match(formatApiError(undefined, 0), /unreachable/i);
  assert.equal(formatApiError('CUSTOM_NEW_ERROR', 400), 'custom new error');
  assert.equal(formatApiError(undefined, 500), 'Request failed. Please try again.');
});

test('appendQueryString encodes defined query values and skips empty/nullish entries', () => {
  assert.equal(appendQueryString('media/list'), 'media/list');
  assert.equal(
    appendQueryString('media/list', {
      limit: 25,
      kind: 'image',
      cursor: undefined,
      empty: '',
      nullable: null,
      archived: false,
      page: 0,
    }),
    'media/list?limit=25&kind=image&archived=false&page=0',
  );
});

test('apiGet, apiPost, and apiClient enforce CSRF headers, same-origin credentials, no-store cache, and JSON handling', async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('auth/me')) {
      return new Response(JSON.stringify({ accountId: 'acc-1', stage: 'READY' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (String(url).includes('community/feed/posts/create')) {
      return new Response(JSON.stringify({ error: 'SPAM_DETECTED' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (String(url).includes('network-fail')) {
      throw new Error('ECONNREFUSED');
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const me = await apiGet('auth/me', { includeSessions: true, blank: '' });
  assert.equal(me.ok, true);
  assert.equal(me.status, 200);
  assert.equal(me.data.accountId, 'acc-1');
  assert.equal(calls[0].url, '/api/proxy/auth/me?includeSessions=true');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.headers['x-mf-csrf'], '1');
  assert.equal(calls[0].init.headers['content-type'], undefined);
  assert.equal(calls[0].init.body, undefined);

  const created = await apiPost('community/feed/posts/create', { body: 'Hello' });
  assert.equal(created.ok, false);
  assert.equal(created.status, 400);
  assert.equal(created.error, 'SPAM_DETECTED');
  assert.equal(calls[1].url, '/api/proxy/community/feed/posts/create');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.headers['x-mf-csrf'], '1');
  assert.equal(calls[1].init.headers['content-type'], 'application/json');
  assert.equal(calls[1].init.body, JSON.stringify({ body: 'Hello' }));

  const viaClient = await apiClient.media.getList({ kind: 'image', limit: 10 });
  assert.equal(viaClient.ok, true);
  assert.equal(calls[2].url, '/api/proxy/media/list?kind=image&limit=10');
  assert.equal(calls[2].init.method, 'GET');

  const postViaClient = await apiClient.media.postMetadataUpdate({ mediaId: 'm-1', altText: 'Slate' });
  assert.equal(postViaClient.ok, true);
  assert.equal(calls[3].url, '/api/proxy/media/metadata/update');
  assert.equal(calls[3].init.method, 'POST');
  assert.equal(calls[3].init.body, JSON.stringify({ mediaId: 'm-1', altText: 'Slate' }));

  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  const offline = await apiFetch('auth/me');
  assert.equal(offline.ok, false);
  assert.equal(offline.status, 0);
  assert.equal(offline.error, 'API_UNAVAILABLE');

  // Caller AbortSignal cancellation returns REQUEST_ABORTED (both pre-aborted and mid-flight)
  const preAborted = new AbortController();
  preAborted.abort();
  let abortedFetchCalled = false;
  globalThis.fetch = async () => {
    abortedFetchCalled = true;
    return new Response('{}', { status: 200 });
  };
  const preRes = await apiFetch('auth/me', { signal: preAborted.signal });
  assert.equal(abortedFetchCalled, false);
  assert.equal(preRes.ok, false);
  assert.equal(preRes.status, 0);
  assert.equal(preRes.error, 'REQUEST_ABORTED');

  const midFlight = new AbortController();
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    setTimeout(() => midFlight.abort(), 5);
  });
  const midRes = await apiFetch('opportunities/search?q=dp', { signal: midFlight.signal });
  assert.equal(midRes.ok, false);
  assert.equal(midRes.status, 0);
  assert.equal(midRes.error, 'REQUEST_ABORTED');
});

test('generated-api.ts matches all 534 openapi/*.json paths, 569 method+path ops, and 526 proxy ALLOWED_PATHS', () => {
  const proxySource = readFileSync(join(repoRoot, 'apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const proxyPaths = extractProxyAllowedPaths(proxySource);

  const oaDir = join(repoRoot, 'openapi');
  const specs = readdirSync(oaDir)
    .filter(name => name.endsWith('.json'))
    .sort()
    .map(file => ({ file, spec: JSON.parse(readFileSync(join(oaDir, file), 'utf8')) }));
  const openApiPaths = extractOpenApiNormalizedPaths(specs);

  const generatedAll = Object.keys(OPENAPI_OPERATIONS).sort();
  assert.deepEqual(generatedAll, openApiPaths);
  assert.equal(generatedAll.length, 534);

  const generatedOps = generatedAll.flatMap(p => OPENAPI_OPERATIONS[p].methods.map(m => `${m} ${p}`)).sort();
  assert.equal(generatedOps.length, 569);

  const generatedProxy = generatedAll.filter(p => OPENAPI_OPERATIONS[p].proxyAllowed).sort();
  assert.deepEqual(generatedProxy, proxyPaths);
  assert.equal(generatedProxy.length, 526);
  assert.equal(generatedAll.length - generatedProxy.length, 8);

  const expectedDomains = [
    'articles',
    'auth',
    'community',
    'credits',
    'discovery',
    'engagements',
    'events',
    'governance',
    'hiring',
    'marketplace',
    'media',
    'moderation',
    'opportunities',
    'pilot',
    'prodops',
    'profile',
    'sandbox',
    'superset',
  ];
  assert.deepEqual(Object.keys(apiClient).sort(), expectedDomains);
});

test('J07: malformed 200, empty 200, unexpected 204, and non-JSON content-type fail closed with typed errors', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // 1. 200 invalid JSON on GET
  globalThis.fetch = async () => new Response('broken', {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
  const badJsonGet = await apiGet('profile/onboarding/resume');
  assert.equal(badJsonGet.ok, false);
  assert.equal(badJsonGet.status, 200);
  assert.equal(badJsonGet.data, null);
  assert.equal(badJsonGet.error, 'INVALID_JSON_RESPONSE');
  assert.equal(badJsonGet.errorKind, 'malformed');
  assert.equal(badJsonGet.outcomeUncertain, false);
  assert.equal(badJsonGet.reconciliation, 'safe_to_retry');

  // 2. 200 invalid JSON on POST marks outcome uncertain (reconcile before retry)
  const badJsonPost = await apiPost('profile/onboarding/step', { step: 'craft' });
  assert.equal(badJsonPost.ok, false);
  assert.equal(badJsonPost.status, 200);
  assert.equal(badJsonPost.data, null);
  assert.equal(badJsonPost.error, 'INVALID_JSON_RESPONSE');
  assert.equal(badJsonPost.errorKind, 'malformed');
  assert.equal(badJsonPost.outcomeUncertain, true);
  assert.equal(badJsonPost.reconciliation, 'reconcile_before_retry');

  // 3. 200 empty body on JSON op
  globalThis.fetch = async () => new Response('   ', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const emptyJson = await apiGet('auth/me');
  assert.equal(emptyJson.ok, false);
  assert.equal(emptyJson.data, null);
  assert.equal(emptyJson.error, 'UNEXPECTED_EMPTY_RESPONSE');
  assert.equal(emptyJson.errorKind, 'malformed');

  // 4. 200 HTML / text/plain masquerading as success on JSON op
  globalThis.fetch = async () => new Response('<html>502 Bad Gateway</html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const htmlRes = await apiGet('profile/taxonomy');
  assert.equal(htmlRes.ok, false);
  assert.equal(htmlRes.data, null);
  assert.equal(htmlRes.error, 'UNEXPECTED_CONTENT_TYPE');
  assert.equal(htmlRes.errorKind, 'malformed');

  // Default Response('broken', { status: 200 }) sets text/plain;charset=UTF-8 (08-probes.mjs case)
  globalThis.fetch = async () => new Response('broken', { status: 200 });
  const probeRes = await apiFetch('profile/onboarding/resume');
  assert.equal(probeRes.ok, false);
  assert.equal(probeRes.data, null);
  assert.equal(probeRes.errorKind, 'malformed');

  // 5. Unexpected 204 / 205 on JSON op fails closed
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const unexpected204Get = await apiGet('profile/onboarding/resume');
  assert.equal(unexpected204Get.ok, false);
  assert.equal(unexpected204Get.status, 204);
  assert.equal(unexpected204Get.data, null);
  assert.equal(unexpected204Get.error, 'UNEXPECTED_NO_CONTENT');
  assert.equal(unexpected204Get.errorKind, 'unexpected_no_content');
  assert.equal(unexpected204Get.outcomeUncertain, false);

  const unexpected204Post = await apiPost('profile/handles/reserve', { handle: 'hero' });
  assert.equal(unexpected204Post.ok, false);
  assert.equal(unexpected204Post.error, 'UNEXPECTED_NO_CONTENT');
  assert.equal(unexpected204Post.outcomeUncertain, true);
  assert.equal(unexpected204Post.reconciliation, 'reconcile_before_retry');
});

test('J07: explicit no-content (204) and binary operations are strictly separated from JSON', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // Explicit 204 allowed
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const ncOk = await apiFetchNoContent('auth/session/revoke', { method: 'POST' });
  assert.equal(ncOk.ok, true);
  assert.equal(ncOk.status, 204);
  assert.equal(ncOk.data, null);

  const ncPostOk = await apiPostNoContent('auth/session/revoke', {});
  assert.equal(ncPostOk.ok, true);
  assert.equal(ncPostOk.status, 204);
  assert.equal(ncPostOk.data, null);

  // Unexpected 200 JSON body rejected for explicit no-content op
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const ncBad = await apiPostNoContent('auth/session/revoke', {});
  assert.equal(ncBad.ok, false);
  assert.equal(ncBad.error, 'INVALID_RESPONSE_SHAPE');
  assert.equal(ncBad.errorKind, 'validation');

  // Binary success
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  globalThis.fetch = async () => new Response(pdfBytes, {
    status: 200,
    headers: { 'content-type': 'application/pdf' },
  });
  const binOk = await apiGetBinary('media/list', undefined, { acceptContentTypes: ['application/pdf'] });
  assert.equal(binOk.ok, true);
  assert.equal(binOk.status, 200);
  assert.equal(binOk.contentType, 'application/pdf');
  assert.ok(binOk.data instanceof Blob);
  assert.equal(binOk.data.size, 5);

  // Binary rejects HTML/JSON masquerading as 200
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'nope' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const binJson = await apiFetchBinary('media/list');
  assert.equal(binJson.ok, false);
  assert.equal(binJson.data, null);
  assert.equal(binJson.error, 'UNEXPECTED_CONTENT_TYPE');

  // Binary rejects 204
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const bin204 = await apiFetchBinary('media/list');
  assert.equal(bin204.ok, false);
  assert.equal(bin204.error, 'UNEXPECTED_NO_CONTENT');

  // Binary rejects wrong MIME when acceptContentTypes specified
  globalThis.fetch = async () => new Response(pdfBytes, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
  const binWrongMime = await apiFetchBinary('media/list', { acceptContentTypes: ['application/pdf'] });
  assert.equal(binWrongMime.ok, false);
  assert.equal(binWrongMime.error, 'UNEXPECTED_CONTENT_TYPE');

  // Binary rejects zero-byte payload unless allowEmpty is true
  globalThis.fetch = async () => new Response(new Uint8Array([]), {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  });
  const binEmpty = await apiFetchBinary('media/list');
  assert.equal(binEmpty.ok, false);
  assert.equal(binEmpty.error, 'UNEXPECTED_EMPTY_RESPONSE');
  const binEmptyAllowed = await apiFetchBinary('media/list', { allowEmpty: true });
  assert.equal(binEmptyAllowed.ok, true);
  assert.equal(binEmptyAllowed.data.size, 0);
});

test('J07: requiredFields and custom validate reject unusable JSON payloads', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => new Response(JSON.stringify({ completedSteps: ['craft'] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const missing = await apiPost('profile/onboarding/step', { step: 'craft' }, {
    requiredFields: ['completedSteps', 'skippedSteps'],
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.data, null);
  assert.equal(missing.error, 'INVALID_RESPONSE_SHAPE');
  assert.equal(missing.errorKind, 'validation');
  assert.deepEqual(missing.validationIssues, ['missing:skippedSteps']);
  assert.equal(missing.outcomeUncertain, true);
  assert.equal(missing.reconciliation, 'reconcile_before_retry');

  globalThis.fetch = async () => new Response(JSON.stringify(['not', 'an', 'object']), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const nonObj = await apiGet('profile/taxonomy', undefined, { requiredFields: ['departments'] });
  assert.equal(nonObj.ok, false);
  assert.deepEqual(nonObj.validationIssues, ['root_not_object']);

  globalThis.fetch = async () => new Response(JSON.stringify({ handle: '   ' }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
  const customInvalid = await apiPost('profile/handles/reserve', { handle: 'hero' }, {
    validate: (d) => (typeof d?.handle === 'string' && d.handle.trim().length > 0)
      ? true
      : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['blank_handle'] },
  });
  assert.equal(customInvalid.ok, false);
  assert.deepEqual(customInvalid.validationIssues, ['blank_handle']);
});

test('J07: 401, 403, 409, 412, 429, timeout, and cancelled requests map to typed errors and reconciliation states', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // 401 empty body
  globalThis.fetch = async () => new Response('', { status: 401 });
  const r401 = await apiPost('profile/onboarding/step', { step: 'craft' });
  assert.equal(r401.ok, false);
  assert.equal(r401.error, 'SESSION_REQUIRED');
  assert.equal(r401.errorKind, 'auth');
  assert.equal(r401.outcomeUncertain, false);
  assert.equal(r401.reconciliation, 'not_needed');

  // 403 empty body
  globalThis.fetch = async () => new Response('', { status: 403 });
  const r403 = await apiGet('auth/me');
  assert.equal(r403.ok, false);
  assert.equal(r403.error, 'FORBIDDEN');
  assert.equal(r403.errorKind, 'forbidden');
  assert.equal(r403.reconciliation, 'not_needed');

  // 409 RFC 9457 problem+json without error field (only code) + extra field preserved
  globalThis.fetch = async () => new Response(JSON.stringify({
    type: 'https://manfund.invalid/problems/ACCOUNT_ALREADY_HAS_HANDLE',
    title: 'Request conflict',
    status: 409,
    code: 'ACCOUNT_ALREADY_HAS_HANDLE',
    handle: 'ownerhero',
    traceId: 'tr-1',
  }), {
    status: 409,
    headers: { 'content-type': 'application/problem+json; charset=utf-8' },
  });
  const r409 = await apiPost('profile/handles/reserve', { handle: 'other' });
  assert.equal(r409.ok, false);
  assert.equal(r409.status, 409);
  assert.equal(r409.error, 'ACCOUNT_ALREADY_HAS_HANDLE');
  assert.equal(r409.errorKind, 'conflict');
  assert.equal(r409.data.handle, 'ownerhero');
  assert.equal(r409.outcomeUncertain, false);
  assert.equal(r409.reconciliation, 'reconcile_before_retry');

  // 409 legacy string status envelope
  globalThis.fetch = async () => new Response(JSON.stringify({ status: 'HANDLE_RETIRED' }), {
    status: 409,
    headers: { 'content-type': 'application/json' },
  });
  const r409Legacy = await apiPost('profile/handles/reserve', { handle: 'old' });
  assert.equal(r409Legacy.error, 'HANDLE_RETIRED');

  // 412 empty body
  globalThis.fetch = async () => new Response('', { status: 412 });
  const r412 = await apiPost('profile/onboarding/step', { step: 'craft' });
  assert.equal(r412.ok, false);
  assert.equal(r412.error, 'VERSION_CONFLICT');
  assert.equal(r412.errorKind, 'precondition');
  assert.equal(r412.reconciliation, 'reconcile_before_retry');

  // 429 empty body with Retry-After seconds
  globalThis.fetch = async () => new Response('', {
    status: 429,
    headers: { 'retry-after': '12' },
  });
  const r429 = await apiPost('profile/onboarding/step', { step: 'craft' });
  assert.equal(r429.ok, false);
  assert.equal(r429.error, 'RATE_LIMITED');
  assert.equal(r429.errorKind, 'rate_limit');
  assert.equal(r429.retryAfterSeconds, 12);
  assert.equal(r429.outcomeUncertain, false);
  assert.equal(r429.reconciliation, 'safe_to_retry');

  // 503 on write -> uncertain
  globalThis.fetch = async () => new Response('', { status: 503 });
  const r503 = await apiPost('profile/onboarding/step', { step: 'craft' });
  assert.equal(r503.ok, false);
  assert.equal(r503.error, 'API_UNAVAILABLE');
  assert.equal(r503.outcomeUncertain, true);
  assert.equal(r503.reconciliation, 'reconcile_before_retry');

  // Timeout on POST -> REQUEST_TIMEOUT + outcomeUncertain: true
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
  const rTimeout = await apiPost('profile/onboarding/step', { step: 'craft' }, { timeoutMs: 25 });
  assert.equal(rTimeout.ok, false);
  assert.equal(rTimeout.status, 0);
  assert.equal(rTimeout.data, null);
  assert.equal(rTimeout.error, 'REQUEST_TIMEOUT');
  assert.equal(rTimeout.errorKind, 'timeout');
  assert.equal(rTimeout.outcomeUncertain, true);
  assert.equal(rTimeout.reconciliation, 'reconcile_before_retry');

  // Timeout on GET -> safe_to_retry
  const rTimeoutGet = await apiGet('profile/onboarding/resume', undefined, { timeoutMs: 25 });
  assert.equal(rTimeoutGet.error, 'REQUEST_TIMEOUT');
  assert.equal(rTimeoutGet.outcomeUncertain, false);
  assert.equal(rTimeoutGet.reconciliation, 'safe_to_retry');

  // Mid-flight cancel on POST -> REQUEST_ABORTED + outcomeUncertain: true
  const abortPost = new AbortController();
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    setTimeout(() => abortPost.abort(), 5);
  });
  const rCancelPost = await apiPost('profile/onboarding/step', { step: 'craft' }, { signal: abortPost.signal });
  assert.equal(rCancelPost.ok, false);
  assert.equal(rCancelPost.error, 'REQUEST_ABORTED');
  assert.equal(rCancelPost.errorKind, 'aborted');
  assert.equal(rCancelPost.outcomeUncertain, true);
  assert.equal(rCancelPost.reconciliation, 'reconcile_before_retry');

  // Friendly error formatting for J07 codes and statuses
  assert.match(formatApiError('INVALID_JSON_RESPONSE', 200), /form input is still here/i);
  assert.match(formatApiError('REQUEST_TIMEOUT', 0), /timed out/i);
  assert.match(formatApiError(undefined, 409), /conflicted/i);
  assert.match(formatApiError(undefined, 412), /updated in another tab/i);
  assert.match(formatApiError(undefined, 429), /too many attempts/i);
});

test('J07: reconcileUncertainWrite reconciles before retrying and avoids duplicate writes', async () => {
  // 1. Uncertain write actually applied -> reconciled_applied, retry NEVER called
  let retryCalls = 0;
  const applied = await reconcileUncertainWrite({
    write: async () => ({
      ok: false,
      status: 200,
      data: null,
      error: 'INVALID_JSON_RESPONSE',
      errorKind: 'malformed',
      outcomeUncertain: true,
      reconciliation: 'reconcile_before_retry',
    }),
    reconcile: async () => ({ ok: true, status: 200, data: { reservedHandle: 'hero' } }),
    isApplied: (state) => state.reservedHandle === 'hero',
    retryWrite: async () => {
      retryCalls += 1;
      return { ok: true, status: 201, data: { handle: 'hero' } };
    },
  });
  assert.equal(applied.outcome, 'reconciled_applied');
  assert.equal(retryCalls, 0);

  // 2. Uncertain write NOT applied -> retry runs once and succeeds
  const retried = await reconcileUncertainWrite({
    write: async () => ({
      ok: false,
      status: 0,
      data: null,
      error: 'REQUEST_TIMEOUT',
      errorKind: 'timeout',
      outcomeUncertain: true,
      reconciliation: 'reconcile_before_retry',
    }),
    reconcile: async () => ({ ok: true, status: 200, data: { reservedHandle: null } }),
    isApplied: (state) => state.reservedHandle === 'hero',
    retryWrite: async () => {
      retryCalls += 1;
      return { ok: true, status: 201, data: { handle: 'hero' } };
    },
  });
  assert.equal(retried.outcome, 'reconciled_absent_retry_succeeded');
  assert.equal(retryCalls, 1);

  // 3. Reconcile read fails -> stops and keeps outcomeUncertain: true without retrying
  const recFailed = await reconcileUncertainWrite({
    write: async () => ({
      ok: false,
      status: 0,
      data: null,
      error: 'REQUEST_TIMEOUT',
      errorKind: 'timeout',
      outcomeUncertain: true,
      reconciliation: 'reconcile_before_retry',
    }),
    reconcile: async () => ({ ok: false, status: 503, data: null, error: 'API_UNAVAILABLE' }),
    isApplied: () => false,
    retryWrite: async () => {
      retryCalls += 1;
      return { ok: true, status: 201, data: { handle: 'hero' } };
    },
  });
  assert.equal(recFailed.outcome, 'reconciliation_failed');
  assert.equal(recFailed.result.outcomeUncertain, true);
  assert.equal(retryCalls, 1);

  // 4. Definitive 400 validation error -> no reconcile, no retry
  let reconcileCalls = 0;
  const rejected = await reconcileUncertainWrite({
    write: async () => ({
      ok: false,
      status: 400,
      data: { error: 'INVALID_HANDLE' },
      error: 'INVALID_HANDLE',
      errorKind: 'client',
      outcomeUncertain: false,
      reconciliation: 'not_needed',
    }),
    reconcile: async () => {
      reconcileCalls += 1;
      return { ok: true, status: 200, data: {} };
    },
    isApplied: () => false,
  });
  assert.equal(rejected.outcome, 'failed');
  assert.equal(reconcileCalls, 0);
});

test('J07 review fixes: body-read timeout/abort, 200 problem+json, JSON null/primitive, and binary text/plain fail closed', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // 1. Timeout during res.text() body read on POST -> REQUEST_TIMEOUT + uncertain
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: () => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(init.signal.reason), { once: true });
    }),
  });
  const bodyTimeout = await apiPost('profile/onboarding/step', { step: 'craft' }, { timeoutMs: 25 });
  assert.equal(bodyTimeout.ok, false);
  assert.equal(bodyTimeout.error, 'REQUEST_TIMEOUT');
  assert.equal(bodyTimeout.errorKind, 'timeout');
  assert.equal(bodyTimeout.outcomeUncertain, true);
  assert.equal(bodyTimeout.reconciliation, 'reconcile_before_retry');

  // 2. Caller abort during res.text() body read on GET -> REQUEST_ABORTED
  const acText = new AbortController();
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: () => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true });
      setTimeout(() => acText.abort(), 5);
    }),
  });
  const bodyAbort = await apiGet('profile/onboarding/resume', undefined, { signal: acText.signal });
  assert.equal(bodyAbort.ok, false);
  assert.equal(bodyAbort.error, 'REQUEST_ABORTED');
  assert.equal(bodyAbort.errorKind, 'aborted');
  assert.equal(bodyAbort.outcomeUncertain, false);

  // 3. Caller abort during res.blob() body read -> REQUEST_ABORTED
  const acBlob = new AbortController();
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/pdf' }),
    blob: () => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true });
      setTimeout(() => acBlob.abort(), 5);
    }),
  });
  const blobAbort = await apiGetBinary('media/list', undefined, { signal: acBlob.signal });
  assert.equal(blobAbort.ok, false);
  assert.equal(blobAbort.error, 'REQUEST_ABORTED');
  assert.equal(blobAbort.errorKind, 'aborted');

  // 4. Timeout during no-content non-204 body read -> REQUEST_TIMEOUT
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/plain' }),
    text: () => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(init.signal.reason), { once: true });
    }),
  });
  const ncTimeout = await apiFetchNoContent('auth/session/revoke', { method: 'POST', timeoutMs: 25 });
  assert.equal(ncTimeout.ok, false);
  assert.equal(ncTimeout.error, 'REQUEST_TIMEOUT');
  assert.equal(ncTimeout.errorKind, 'timeout');
  assert.equal(ncTimeout.outcomeUncertain, true);

  // 5. HTTP 200 with application/problem+json rejected on JSON success path
  globalThis.fetch = async () => new Response(JSON.stringify({
    type: 'https://manfund.invalid/problems/ERR',
    status: 500,
    code: 'INTERNAL_ERROR',
  }), {
    status: 200,
    headers: { 'content-type': 'application/problem+json; charset=utf-8' },
  });
  const problem200 = await apiGet('profile/onboarding/resume');
  assert.equal(problem200.ok, false);
  assert.equal(problem200.data, null);
  assert.equal(problem200.error, 'UNEXPECTED_CONTENT_TYPE');
  assert.equal(problem200.errorKind, 'malformed');

  // 6. Top-level JSON null and primitive rejected on JSON success path
  globalThis.fetch = async () => new Response('null', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const nullJson = await apiGet('auth/me');
  assert.equal(nullJson.ok, false);
  assert.equal(nullJson.error, 'INVALID_RESPONSE_SHAPE');
  assert.deepEqual(nullJson.validationIssues, ['root_is_null']);

  globalThis.fetch = async () => new Response('"unexpected"', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const primJson = await apiGet('auth/me');
  assert.equal(primJson.ok, false);
  assert.equal(primJson.error, 'INVALID_RESPONSE_SHAPE');
  assert.deepEqual(primJson.validationIssues, ['root_not_object_or_array']);

  // 7. Binary 200 with default text/plain HTML rejected unless explicitly allowed
  globalThis.fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 200 });
  const binText = await apiFetchBinary('media/list');
  assert.equal(binText.ok, false);
  assert.equal(binText.data, null);
  assert.equal(binText.error, 'UNEXPECTED_CONTENT_TYPE');

  const binTextAllowed = await apiFetchBinary('media/list', { acceptContentTypes: ['text/plain'] });
  assert.equal(binTextAllowed.ok, true);
  assert.ok(binTextAllowed.data instanceof Blob);
});
