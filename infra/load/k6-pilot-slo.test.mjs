import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const SCRIPT_PATH = resolve('infra/load/k6-pilot-slo.js');

function loadK6Script(envOverrides = {}, fetchHandler) {
  const raw = readFileSync(SCRIPT_PATH, 'utf8');
  // Transform ES imports/exports minimally to execute the real script body in a VM with mocked k6 modules.
  const metrics = {
    counters: new Map(),
    rates: new Map(),
    trends: new Map(),
  };
  const calls = [];
  const checks = [];

  class MockCounter {
    constructor(name) {
      this.name = name;
      metrics.counters.set(name, 0);
    }
    add(n = 1) {
      metrics.counters.set(this.name, (metrics.counters.get(this.name) || 0) + n);
    }
  }
  class MockRate {
    constructor(name) {
      this.name = name;
      metrics.rates.set(name, []);
    }
    add(v) {
      metrics.rates.get(this.name).push(v ? 1 : 0);
    }
  }
  class MockTrend {
    constructor(name) {
      this.name = name;
      metrics.trends.set(name, []);
    }
    add(v) {
      metrics.trends.get(this.name).push(v);
    }
  }

  const http = {
    expectedStatuses: (...codes) => ({ expectedStatuses: codes }),
    get(url, opts = {}) {
      calls.push({ method: 'GET', url, tags: opts.tags || {}, headers: opts.headers || {} });
      return fetchHandler('GET', url, null, opts);
    },
    post(url, body, opts = {}) {
      calls.push({ method: 'POST', url, body, tags: opts.tags || {}, headers: opts.headers || {} });
      return fetchHandler('POST', url, body, opts);
    },
  };
  const check = (val, spec) => {
    let all = true;
    for (const [label, fn] of Object.entries(spec)) {
      const ok = Boolean(fn(val));
      checks.push({ label, ok });
      if (!ok) all = false;
    }
    return all;
  };
  const sleep = () => {};

  const transformed = raw
    .replace(/^import\s+\{\s*check,\s*sleep\s*\}\s+from\s+'k6';\s*$/m, '')
    .replace(/^import\s+http\s+from\s+'k6\/http';\s*$/m, '')
    .replace(/^import\s+\{\s*Counter,\s*Rate,\s*Trend\s*\}\s+from\s+'k6\/metrics';\s*$/m, '')
    .replace(/^export\s+(const|function)\s+/gm, '$1 ')
    .replace(/^export\s+default\s+function\s*\(/m, 'function __default(');

  const exportNames = [
    'options',
    'authenticatedJourney',
    'denialProbe',
    'verifyFixtureCardinality',
    'handleSummary',
    '__default',
  ];

  const context = vm.createContext({
    __ENV: { ...envOverrides },
    __VU: 1,
    __ITER: 2,
    http,
    check,
    sleep,
    Counter: MockCounter,
    Rate: MockRate,
    Trend: MockTrend,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Map,
    encodeURIComponent,
  });

  const mod = vm.runInContext(
    `${transformed}\n;({ ${exportNames.join(', ')} });`,
    context,
    { filename: SCRIPT_PATH },
  );

  return { mod, metrics, calls, checks, context };
}

test('J25: k6-pilot-slo separates denial traffic, asserts authenticated writes + durable read-back, and sets PDF p.44 thresholds', () => {
  const sentMessages = [];
  const { mod, metrics, calls, checks } = loadK6Script(
    {
      MANFUND_BASE_URL: 'http://127.0.0.1:3001',
      MANFUND_DATA_SCALE: '10x',
      MANFUND_ACCOUNT_POOL_SIZE: '300',
      MANFUND_PRODUCTION_COUNT: '5',
      MANFUND_AUTH_SESSIONS_JSON: JSON.stringify([
        {
          token: 'tok-synthetic-1',
          applicationId: '11111111-1111-4111-8111-111111111111',
          offerId: '22222222-2222-4222-8222-222222222222',
          projectId: '33333333-3333-4333-8333-333333333333',
        },
      ]),
      MANFUND_TELEMETRY_SNAPSHOT_JSON: JSON.stringify({
        cpuPct: 31.5,
        memoryRssMb: 412,
        dbConnectionWaitMs: 4.2,
        workerQueueAgeMs: 120,
        realtimeLagMs: 48,
        coreRouteMedianMs: 1450,
      }),
    },
    (method, url, body) => {
      if (url.endsWith('/api/v1/health/live')) {
        return { status: 200, body: JSON.stringify({ status: 'live' }), timings: { duration: 12 } };
      }
      if (url.endsWith('/api/v1/governance/transparency')) {
        return { status: 200, body: JSON.stringify({ policies: [] }), timings: { duration: 35 } };
      }
      if (url.endsWith('/api/v1/discovery/trends')) {
        return { status: 200, body: JSON.stringify({ trends: [] }), timings: { duration: 48 } };
      }
      if (url.endsWith('/api/v1/prodops/autosave') && method === 'POST') {
        const parsed = JSON.parse(body);
        // Mirror packages/prodops/postgres-prodops.mjs contract strictly
        if (typeof parsed.resourceKey !== 'string' || parsed.resourceKey.trim().length < 2) {
          return { status: 400, body: JSON.stringify({ error: 'INVALID_KEY' }), timings: { duration: 15 } };
        }
        return {
          status: 200,
          body: JSON.stringify({
            resource_key: parsed.resourceKey.trim(),
            content: parsed.content ?? {},
            version: 1,
          }),
          timings: { duration: 95 },
        };
      }
      if (url.endsWith('/api/v1/hiring/messages/send') && method === 'POST') {
        const parsed = JSON.parse(body);
        const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
        if (!uuidV4Re.test(String(parsed.requestId || ''))) {
          return { status: 400, body: JSON.stringify({ error: 'INVALID_REQUEST_ID' }), timings: { duration: 15 } };
        }
        const rec = { id: parsed.requestId, body: parsed.body };
        sentMessages.push(rec);
        return { status: 201, body: JSON.stringify(rec), timings: { duration: 110 } };
      }
      if (url.includes('/api/v1/hiring/messages?applicationId=') && method === 'GET') {
        return { status: 200, body: JSON.stringify({ messages: sentMessages }), timings: { duration: 42 } };
      }
      if (url.includes('/api/v1/engagements/offers/detail?id=') && method === 'GET') {
        return { status: 200, body: JSON.stringify({ offer: { id: '22222222-2222-4222-8222-222222222222', status: 'ISSUED', version: 1 } }), timings: { duration: 55 } };
      }
      if (url.endsWith('/api/v1/community/posts') && method === 'POST') {
        return { status: 401, body: JSON.stringify({ error: 'AUTH_REQUIRED' }), timings: { duration: 9 } };
      }
      return { status: 404, body: '{}', timings: { duration: 5 } };
    },
  );

  // Threshold invariants (convert cross-realm VM arrays)
  assert.deepEqual([...mod.options.thresholds['http_req_duration{kind:read}']], ['p(95)<500']);
  assert.deepEqual([...mod.options.thresholds['http_req_duration{kind:write}']], ['p(95)<800']);
  assert.deepEqual([...mod.options.thresholds['auth_write_success_count']], ['count>0']);
  assert.deepEqual([...mod.options.thresholds['auth_readback_verified_count']], ['count>0']);
  assert.deepEqual([...mod.options.thresholds['unexpected_error_rate']], ['rate<0.01']);
  assert.equal(mod.options.scenarios.denial_probe.tags.kind, 'denial');
  assert.equal(mod.options.scenarios.pilot_ramp.stages[0].target, 10);
  assert.equal(mod.options.scenarios.pilot_ramp.stages[1].target, 20);
  assert.equal(mod.options.scenarios.pilot_ramp.stages[2].target, 30);

  mod.authenticatedJourney();
  mod.denialProbe();

  // Verify denial traffic is strictly tagged `kind: 'denial'` and never `kind: 'write'`
  const denialCalls = calls.filter((c) => c.url.endsWith('/api/v1/community/posts'));
  assert.equal(denialCalls.length, 1);
  assert.equal(denialCalls[0].tags.kind, 'denial');

  const writeCalls = calls.filter((c) => c.tags.kind === 'write');
  assert.equal(writeCalls.length, 2, 'draft_save and message_send must both be tagged kind:write');
  assert.ok(checks.every((c) => c.ok), `Failed checks: ${checks.filter((c) => !c.ok).map((c) => c.label).join(', ')}`);

  assert.equal(metrics.counters.get('auth_write_success_count'), 2);
  assert.equal(metrics.counters.get('auth_readback_verified_count'), 1);
  assert.equal(metrics.counters.get('denial_expected_count'), 1);
  assert.equal(metrics.counters.get('unexpected_error_count'), 0);

  const summaryOut = mod.handleSummary({
    metrics: {
      'http_req_duration{kind:read}': { values: { 'p(95)': 55 } },
      'http_req_duration{kind:write}': { values: { 'p(95)': 110 } },
      auth_write_attempt_count: { values: { count: 2 } },
      auth_write_success_count: { values: { count: 2 } },
      auth_write_success_rate: { values: { rate: 1 } },
      auth_read_success_count: { values: { count: 5 } },
      auth_readback_verified_count: { values: { count: 1 } },
      denial_expected_count: { values: { count: 1 } },
      unexpected_error_count: { values: { count: 0 } },
      unexpected_error_rate: { values: { rate: 0 } },
      op_duration_message_send_ms: { values: { med: 110, 'p(95)': 110 } },
      op_size_message_send_bytes: { values: { avg: 64, 'p(95)': 64 } },
    },
  });
  const parsed = JSON.parse(summaryOut.stdout);
  assert.equal(parsed.scenario.dataScale, '10x');
  assert.equal(parsed.scenario.accountPoolSize, 300);
  assert.equal(parsed.totals.authWriteSuccesses, 2);
  assert.equal(parsed.totals.readbackVerified, 1);
  assert.equal(parsed.totals.denialExpected, 1);
  assert.equal(parsed.infrastructure.workerQueueAgeMs, 120);
  assert.equal(parsed.infrastructure.realtimeLagMs, 48);
  assert.equal(parsed.pdfP44Targets.warmReadP95Under500Ms, true);
  assert.equal(parsed.pdfP44Targets.writeP95Under800Ms, true);
  assert.equal(parsed.pdfP44Targets.zeroSuccessWritesBlocked, true);
  assert.equal(parsed.pdfP44Targets.coreRouteMedianUnder3000Ms, true);
});

test('J25: zero authenticated write success fails closed and is flagged in summary', () => {
  const { mod, metrics } = loadK6Script(
    { MANFUND_BASE_URL: 'http://127.0.0.1:3001' },
    (_method, url) => {
      if (url.endsWith('/api/v1/health/live')) return { status: 200, body: '{"status":"live"}', timings: { duration: 10 } };
      return { status: 200, body: '{}', timings: { duration: 10 } };
    },
  );
  mod.authenticatedJourney();
  assert.equal(metrics.counters.get('auth_write_success_count'), 0);
  assert.equal(metrics.counters.get('unexpected_error_count'), 1);

  const summary = JSON.parse(
    mod.handleSummary({
      metrics: {
        auth_write_success_count: { values: { count: 0 } },
        unexpected_error_rate: { values: { rate: 0.25 } },
      },
    }).stdout,
  );
  assert.equal(summary.pdfP44Targets.zeroSuccessWritesBlocked, false);
  assert.equal(summary.pdfP44Targets.writeP95Under800Ms, false);
  assert.equal(summary.pdfP44Targets.unexpectedErrorRateUnder1Pct, false);
});

test('J25: detects lost write when message_send returns 201 but durable read-back omits it', () => {
  const { mod, metrics, checks } = loadK6Script(
    {
      MANFUND_BASE_URL: 'http://127.0.0.1:3001',
      MANFUND_AUTH_SESSIONS_JSON: JSON.stringify([
        { token: 'tok-synthetic-2', applicationId: '11111111-1111-4111-8111-111111111111' },
      ]),
    },
    (method, url, body) => {
      if (url.endsWith('/api/v1/health/live')) return { status: 200, body: '{"status":"live"}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/governance/transparency')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/discovery/trends')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/hiring/messages/send') && method === 'POST') {
        const parsed = JSON.parse(body);
        return { status: 201, body: JSON.stringify({ id: parsed.requestId, body: parsed.body }), timings: { duration: 40 } };
      }
      if (url.includes('/api/v1/hiring/messages?applicationId=')) {
        return { status: 200, body: JSON.stringify({ messages: [] }), timings: { duration: 20 } };
      }
      return { status: 404, body: '{}', timings: { duration: 5 } };
    },
  );
  mod.authenticatedJourney();
  assert.equal(metrics.counters.get('auth_write_success_count'), 1);
  assert.equal(metrics.counters.get('auth_readback_verified_count'), 0);
  assert.equal(metrics.counters.get('unexpected_error_count'), 1);
  assert.equal(checks.find((c) => c.label === 'message readback persisted')?.ok, false);
});

test('J25: offers/draft path sends valid ENGAGEMENT_TYPES and PAY_BASES matching validateOfferDraft', async () => {
  const { validateOfferDraft } = await import('../../packages/engagements/offers.mjs');
  let capturedDraftBody = null;
  const sentMessages = [];
  const { mod, metrics, checks } = loadK6Script(
    {
      MANFUND_BASE_URL: 'http://127.0.0.1:3001',
      MANFUND_AUTH_SESSIONS_JSON: JSON.stringify([
        {
          token: 'tok-synthetic-offer',
          applicationId: '11111111-1111-4111-8111-111111111111',
          allowOfferDraft: true,
        },
      ]),
    },
    (method, url, body) => {
      if (url.endsWith('/api/v1/health/live')) return { status: 200, body: '{"status":"live"}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/governance/transparency')) return { status: 200, body: '{"policies":[]}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/discovery/trends')) return { status: 200, body: '{"trends":[]}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/engagements/offers/draft') && method === 'POST') {
        capturedDraftBody = JSON.parse(body);
        const validated = validateOfferDraft(capturedDraftBody);
        return {
          status: 201,
          body: JSON.stringify({ id: '99999999-9999-4999-8999-999999999999', termsHash: validated.termsHash }),
          timings: { duration: 70 },
        };
      }
      if (url.endsWith('/api/v1/hiring/messages/send') && method === 'POST') {
        const parsed = JSON.parse(body);
        const rec = { id: parsed.requestId, body: parsed.body };
        sentMessages.push(rec);
        return { status: 201, body: JSON.stringify(rec), timings: { duration: 40 } };
      }
      if (url.includes('/api/v1/hiring/messages?applicationId=')) {
        return { status: 200, body: JSON.stringify({ messages: sentMessages }), timings: { duration: 20 } };
      }
      return { status: 404, body: '{}', timings: { duration: 5 } };
    },
  );
  mod.authenticatedJourney();
  assert.ok(capturedDraftBody, 'offers/draft must be called when allowOfferDraft=true and no projectId');
  assert.equal(capturedDraftBody.engagementType, 'CONTRACT');
  assert.equal(capturedDraftBody.payBasis, 'PROJECT');
  assert.equal(checks.find((c) => c.label === 'draft save 200/201')?.ok, true);
  assert.equal(checks.find((c) => c.label === 'draft save shape')?.ok, true);
  assert.equal(metrics.counters.get('auth_write_success_count'), 2);
  assert.equal(metrics.counters.get('auth_readback_verified_count'), 1);
});

test('R06: failed message_send MUST NOT satisfy readback or inflate auth_read_success_count; splits skipped and failed counters', () => {
  const { mod, metrics, checks } = loadK6Script(
    {
      MANFUND_BASE_URL: 'http://127.0.0.1:3001',
      MANFUND_AUTH_SESSIONS_JSON: JSON.stringify([
        { token: 'tok-synthetic-fail', applicationId: '11111111-1111-4111-8111-111111111111' },
      ]),
    },
    (method, url) => {
      if (url.endsWith('/api/v1/health/live')) return { status: 200, body: '{"status":"live"}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/governance/transparency')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/discovery/trends')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/hiring/messages/send') && method === 'POST') {
        return { status: 500, body: '{"error":"SEND_FAILED"}', timings: { duration: 40 } };
      }
      if (url.includes('/api/v1/hiring/messages?applicationId=')) {
        return { status: 200, body: JSON.stringify({ messages: [] }), timings: { duration: 20 } };
      }
      return { status: 404, body: '{}', timings: { duration: 5 } };
    },
  );
  mod.authenticatedJourney();
  assert.equal(metrics.counters.get('auth_write_success_count'), 0);
  assert.equal(metrics.counters.get('auth_readback_verified_count'), 0);
  assert.equal(metrics.counters.get('auth_readback_skipped_count'), 1, 'skipped readback after failed send must be counted explicitly');
  assert.equal(metrics.counters.get('auth_readback_failed_count'), 0);
  // Only the 3 public reads (health_live + transparency + trends) increment auth_read_success_count, NOT the skipped readback!
  assert.equal(metrics.counters.get('auth_read_success_count'), 3, 'failed send readback must NOT inflate auth_read_success_count');
  assert.equal(checks.find((c) => c.label === 'message readback persisted'), undefined, 'must not claim persisted check passed when sendOk is false');

  // Verify fixture cardinality gate fails closed on undersized 10x runs and passes when verified
  const badCard = mod.verifyFixtureCardinality({
    expectedDataScale: '10x',
    expectedAccounts: 300,
    expectedProductions: 5,
    actualAccounts: 10,
    actualProductions: 1,
    baselineOpportunities: 20,
    actualOpportunities: 120,
  });
  assert.equal(badCard.ok, false);
  assert.ok(badCard.issues.includes('accounts:10<300'));
  assert.ok(badCard.issues.includes('opportunities:120<200'));
  const okCard = mod.verifyFixtureCardinality({
    expectedDataScale: '10x',
    expectedAccounts: 300,
    expectedProductions: 5,
    actualAccounts: 300,
    actualProductions: 5,
    baselineOpportunities: 20,
    actualOpportunities: 200,
  });
  assert.equal(okCard.ok, true);
});

test('R06/R05: repeated authenticatedJourney iterations obey atomic createOnly + expectedVersion contract on prodops/autosave', () => {
  const drafts = new Map();
  const { mod, metrics, checks, context } = loadK6Script(
    {
      MANFUND_BASE_URL: 'http://127.0.0.1:3001',
      MANFUND_RUN_ID: 'r06-test-run',
      MANFUND_AUTH_SESSIONS_JSON: JSON.stringify([
        {
          token: 'tok-synthetic-iter',
          projectId: '33333333-3333-4333-8333-333333333333',
        },
      ]),
    },
    (method, url, body) => {
      if (url.endsWith('/api/v1/health/live')) return { status: 200, body: '{"status":"live"}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/governance/transparency')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/discovery/trends')) return { status: 200, body: '{}', timings: { duration: 10 } };
      if (url.endsWith('/api/v1/prodops/autosave') && method === 'POST') {
        const parsed = JSON.parse(body);
        const key = String(parsed.resourceKey || '').trim();
        const existing = drafts.get(key);
        if (parsed.forceOverwrite === true) {
          const next = { resource_key: key, content: parsed.content, version: (existing?.version ?? 0) + 1 };
          drafts.set(key, next);
          return { status: 200, body: JSON.stringify(next), timings: { duration: 20 } };
        }
        if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== null && !parsed.createOnly) {
          if (!existing || existing.version !== Number(parsed.expectedVersion)) {
            return { status: 409, body: JSON.stringify({ error: 'DRAFT_VERSION_CONFLICT', currentVersion: existing?.version ?? null }), timings: { duration: 20 } };
          }
          const next = { resource_key: key, content: parsed.content, version: existing.version + 1 };
          drafts.set(key, next);
          return { status: 200, body: JSON.stringify(next), timings: { duration: 20 } };
        }
        if (existing) {
          return { status: 409, body: JSON.stringify({ error: parsed.createOnly ? 'DRAFT_VERSION_CONFLICT' : 'DRAFT_VERSION_REQUIRED', currentVersion: existing.version }), timings: { duration: 20 } };
        }
        const created = { resource_key: key, content: parsed.content, version: 1 };
        drafts.set(key, created);
        return { status: 200, body: JSON.stringify(created), timings: { duration: 20 } };
      }
      return { status: 404, body: '{}', timings: { duration: 5 } };
    },
  );

  context.__ITER = 0;
  mod.authenticatedJourney();
  context.__ITER = 1;
  mod.authenticatedJourney();
  context.__ITER = 2;
  mod.authenticatedJourney();

  assert.equal(metrics.counters.get('auth_write_success_count'), 3, 'all 3 iterations must succeed against strict R05 autosave');
  assert.equal(metrics.counters.get('unexpected_error_count'), 0);
  assert.ok(checks.every((c) => c.ok), `Failed checks: ${checks.filter((c) => !c.ok).map((c) => c.label).join(', ')}`);
  assert.equal(drafts.size, 1);
  assert.equal([...drafts.values()][0].version, 3);
});
