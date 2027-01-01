import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

// MAN-FUND Pilot SLO Load Test (H4 / J25)
// Aligns with PDF p.44 targets:
// - 100 synthetic accounts & 5 productions, then 300 accounts at 10 / 20 / 30 simultaneous sessions
// - Repeat at 10x data scale via MANFUND_DATA_SCALE=10x
// - Warm reads p95 < 500ms, authenticated writes p95 < 800ms, unexpected errors < 1%
// - Median core-route usability target < 3000ms (recorded separately from cold/upload/provider latency)
//
// Denial probes (anonymous 401/403 checks) are strictly isolated from `kind:write` traffic
// so committed write SLOs and success counts can never be spoofed by rejections.

const BASE_URL = (__ENV.MANFUND_BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const DATA_SCALE = __ENV.MANFUND_DATA_SCALE || '1x';
const ACCOUNT_POOL_SIZE = Number(__ENV.MANFUND_ACCOUNT_POOL_SIZE || 100);
const PRODUCTION_COUNT = Number(__ENV.MANFUND_PRODUCTION_COUNT || 5);
const REQUIRE_AUTH_WRITES = __ENV.MANFUND_REQUIRE_AUTH_WRITES !== '0';

const DEFAULT_APPLICATION_ID = __ENV.MANFUND_APPLICATION_ID || '';
const DEFAULT_OFFER_ID = __ENV.MANFUND_OFFER_ID || '';
const DEFAULT_PROJECT_ID = __ENV.MANFUND_PROJECT_ID || '';

// Custom metrics: explicit success & error accounting (never mask missing writes)
export const authWriteAttempts = new Counter('auth_write_attempt_count');
export const authWriteSuccesses = new Counter('auth_write_success_count');
export const authWriteSuccessRate = new Rate('auth_write_success_rate');
export const authReadSuccesses = new Counter('auth_read_success_count');
export const readbackVerifiedCount = new Counter('auth_readback_verified_count');
export const readbackFailedCount = new Counter('auth_readback_failed_count');
export const readbackSkippedCount = new Counter('auth_readback_skipped_count');
export const denialExpectedCount = new Counter('denial_expected_count');
export const unexpectedErrorCount = new Counter('unexpected_error_count');
export const unexpectedErrorRate = new Rate('unexpected_error_rate');

// Per-operation latency & response-size Trends (report p50/p95 per op)
export const opDuration = {
  health_live: new Trend('op_duration_health_live_ms', true),
  transparency: new Trend('op_duration_transparency_ms', true),
  trends: new Trend('op_duration_trends_ms', true),
  draft_save: new Trend('op_duration_draft_save_ms', true),
  message_send: new Trend('op_duration_message_send_ms', true),
  message_readback: new Trend('op_duration_message_readback_ms', true),
  offer_readback: new Trend('op_duration_offer_readback_ms', true),
};

export const opResponseSize = {
  health_live: new Trend('op_size_health_live_bytes'),
  transparency: new Trend('op_size_transparency_bytes'),
  trends: new Trend('op_size_trends_bytes'),
  draft_save: new Trend('op_size_draft_save_bytes'),
  message_send: new Trend('op_size_message_send_bytes'),
  message_readback: new Trend('op_size_message_readback_bytes'),
  offer_readback: new Trend('op_size_offer_readback_bytes'),
};

function parseSessionFixtures() {
  if (__ENV.MANFUND_AUTH_SESSIONS_JSON) {
    try {
      const parsed = JSON.parse(__ENV.MANFUND_AUTH_SESSIONS_JSON);
      if (Array.isArray(parsed)) return parsed.filter((s) => s && (s.token || s.cookie));
    } catch {
      return [];
    }
  }
  const token = __ENV.MANFUND_AUTH_TOKEN || '';
  const cookie = __ENV.MANFUND_SESSION_COOKIE || '';
  if (token || cookie) {
    return [{
      token,
      cookie,
      applicationId: DEFAULT_APPLICATION_ID,
      offerId: DEFAULT_OFFER_ID,
      projectId: DEFAULT_PROJECT_ID,
    }];
  }
  return [];
}

const SESSION_FIXTURES = parseSessionFixtures();
const DRAFT_RUN_ID = __ENV.MANFUND_RUN_ID || String(Date.now());
const draftVersionsByKey = new Map();

function authHeadersFor(session) {
  const headers = { 'content-type': 'application/json' };
  if (session.token) headers.authorization = `Bearer ${session.token}`;
  if (session.cookie) headers.cookie = session.cookie;
  return headers;
}

function makeUuidV4(vu, iter, salt = 0) {
  const hex = (n, len) => Math.abs(Math.trunc(n)).toString(16).padStart(len, '0').slice(-len);
  const t = Date.now();
  const p1 = hex(t ^ (vu * 2654435761), 8);
  const p2 = hex((iter + salt) * 40503, 4);
  const p3 = `4${hex(vu + iter + salt, 3)}`;
  const p4 = `${['8', '9', 'a', 'b'][(vu + iter + salt) % 4]}${hex((t >> 4) ^ (iter * 97), 3)}`;
  const p5 = `${hex(vu, 4)}${hex(iter, 4)}${hex(t & 0xffff, 4)}`;
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function safeJson(res) {
  if (!res || typeof res.body !== 'string' || !res.body) return null;
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

function recordOp(opKey, res) {
  if (opDuration[opKey] && res?.timings && Number.isFinite(res.timings.duration)) {
    opDuration[opKey].add(res.timings.duration);
  }
  const bytes = typeof res?.body === 'string' ? res.body.length : 0;
  if (opResponseSize[opKey]) {
    opResponseSize[opKey].add(bytes);
  }
}

export const options = {
  scenarios: {
    pilot_ramp: {
      executor: 'ramping-vus',
      exec: 'authenticatedJourney',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 10 },
        { duration: '1m', target: 20 },
        { duration: '1m', target: 30 },
        { duration: '30s', target: 0 },
      ],
      tags: { scenario: 'pilot_ramp' },
    },
    denial_probe: {
      executor: 'constant-vus',
      exec: 'denialProbe',
      vus: 2,
      duration: '30s',
      tags: { scenario: 'denial_probe', kind: 'denial' },
    },
  },
  thresholds: {
    'http_req_failed{kind:read}': ['rate<0.01'],
    'http_req_failed{kind:write}': ['rate<0.01'],
    unexpected_error_rate: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<500'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    ...(REQUIRE_AUTH_WRITES
      ? {
          auth_write_success_count: ['count>0'],
          auth_write_success_rate: ['rate>0.99'],
          auth_readback_verified_count: ['count>0'],
        }
      : {}),
    denial_expected_count: ['count>0'],
    op_duration_health_live_ms: ['p(95)<500'],
    op_duration_transparency_ms: ['p(95)<500'],
    op_duration_trends_ms: ['p(95)<500'],
    op_duration_message_send_ms: ['p(95)<800'],
    op_duration_draft_save_ms: ['p(95)<800'],
    op_duration_message_readback_ms: ['p(95)<500'],
    op_duration_offer_readback_ms: ['p(95)<500'],
  },
};

export function authenticatedJourney() {
  // 1. Warm public reads (strict status + JSON shape checks; no status < 500 shortcuts)
  const health = http.get(`${BASE_URL}/api/v1/health/live`, { tags: { kind: 'read', op: 'health_live' } });
  recordOp('health_live', health);
  const healthBody = safeJson(health);
  const healthOk = check(health, {
    'health live 200': (r) => r.status === 200,
    'health live shape': () => healthBody !== null && healthBody.status === 'live',
  });
  if (healthOk) authReadSuccesses.add(1);
  else unexpectedErrorCount.add(1);
  unexpectedErrorRate.add(!healthOk);

  const transparency = http.get(`${BASE_URL}/api/v1/governance/transparency`, {
    tags: { kind: 'read', op: 'transparency' },
  });
  recordOp('transparency', transparency);
  const trBody = safeJson(transparency);
  const trOk = check(transparency, {
    'transparency 200': (r) => r.status === 200,
    'transparency json': () => trBody !== null && typeof trBody === 'object',
  });
  if (trOk) authReadSuccesses.add(1);
  else unexpectedErrorCount.add(1);
  unexpectedErrorRate.add(!trOk);

  const discover = http.get(`${BASE_URL}/api/v1/discovery/trends`, {
    tags: { kind: 'read', op: 'trends' },
  });
  recordOp('trends', discover);
  const discBody = safeJson(discover);
  const discOk = check(discover, {
    'trends 200': (r) => r.status === 200,
    'trends json': () => discBody !== null && typeof discBody === 'object',
  });
  if (discOk) authReadSuccesses.add(1);
  else unexpectedErrorCount.add(1);
  unexpectedErrorRate.add(!discOk);

  // 2. Authenticated write + durable read-back paths
  if (SESSION_FIXTURES.length === 0) {
    if (REQUIRE_AUTH_WRITES) {
      authWriteAttempts.add(1);
      authWriteSuccessRate.add(0);
      unexpectedErrorCount.add(1);
      unexpectedErrorRate.add(1);
    }
    sleep(0.5);
    return;
  }

  const session = SESSION_FIXTURES[(__VU + __ITER) % SESSION_FIXTURES.length];
  const headers = authHeadersFor(session);
  const applicationId = session.applicationId || DEFAULT_APPLICATION_ID;
  const offerId = session.offerId || DEFAULT_OFFER_ID;
  const projectId = session.projectId || DEFAULT_PROJECT_ID;

  // 2a. Save draft (prodops autosave or offer draft when IDs are supplied)
  if (projectId || (applicationId && session.allowOfferDraft)) {
    authWriteAttempts.add(1);
    const useProdops = Boolean(projectId);
    const draftUrl = useProdops
      ? `${BASE_URL}/api/v1/prodops/autosave`
      : `${BASE_URL}/api/v1/engagements/offers/draft`;
    const resourceKey = `k6-draft-${projectId}-${__VU}-${DRAFT_RUN_ID}`;
    const knownVersion = draftVersionsByKey.get(resourceKey);
    const draftPayload = useProdops
      ? {
          resourceKey,
          content: {
            projectId,
            body: `Synthetic draft vu=${__VU} iter=${__ITER}`,
          },
          ...(knownVersion !== undefined ? { expectedVersion: knownVersion } : { createOnly: true }),
        }
      : {
          applicationId,
          ...(offerId ? { offerId } : {}),
          engagementType: 'CONTRACT',
          payStatus: 'PAID',
          currency: 'INR',
          amount: 10000,
          payBasis: 'PROJECT',
          compensationPeriod: 'PROJECT',
          dutiesSummary: `Synthetic k6 draft vu=${__VU} iter=${__ITER}`,
          termsText: 'Synthetic non-live load test terms.',
        };
    const draftRes = http.post(draftUrl, JSON.stringify(draftPayload), {
      headers,
      tags: { kind: 'write', op: 'draft_save' },
    });
    recordOp('draft_save', draftRes);
    const draftBody = safeJson(draftRes);
    const draftOk = check(draftRes, {
      'draft save 200/201': (r) => r.status === 200 || r.status === 201,
      'draft save shape': () =>
        draftBody !== null &&
        typeof draftBody === 'object' &&
        !draftBody.error &&
        (useProdops
          ? draftBody.resource_key === resourceKey && Number.isInteger(draftBody.version)
          : Boolean(draftBody.id || draftBody.offerId || draftBody.offer)),
    });
    if (draftOk && useProdops && Number.isInteger(draftBody?.version)) {
      draftVersionsByKey.set(resourceKey, draftBody.version);
    }
    if (draftOk) authWriteSuccesses.add(1);
    else unexpectedErrorCount.add(1);
    authWriteSuccessRate.add(draftOk);
    unexpectedErrorRate.add(!draftOk);
  }

  // 2b. Authenticated message send with unique requestId + durable read-back verification
  if (applicationId) {
    const requestId = makeUuidV4(__VU, __ITER, 1);
    const msgText = `k6-msg ${requestId.slice(0, 8)} scale=${DATA_SCALE}`;
    authWriteAttempts.add(1);
    const sendRes = http.post(
      `${BASE_URL}/api/v1/hiring/messages/send`,
      JSON.stringify({ applicationId, body: msgText, requestId }),
      { headers, tags: { kind: 'write', op: 'message_send' } },
    );
    recordOp('message_send', sendRes);
    const sendBody = safeJson(sendRes);
    const sendOk = check(sendRes, {
      'message send 200/201': (r) => r.status === 200 || r.status === 201,
      'message send shape': () =>
        sendBody !== null &&
        typeof sendBody.id === 'string' &&
        sendBody.id === requestId &&
        sendBody.body === msgText,
    });
    if (sendOk) authWriteSuccesses.add(1);
    else unexpectedErrorCount.add(1);
    authWriteSuccessRate.add(sendOk);
    unexpectedErrorRate.add(!sendOk);

    // Durable read-back: split verified, failed, and skipped (when send failed).
    // A failed send MUST NEVER satisfy readback or inflate authReadSuccesses.
    if (!sendOk) {
      readbackSkippedCount.add(1);
    } else {
      const listRes = http.get(
        `${BASE_URL}/api/v1/hiring/messages?applicationId=${encodeURIComponent(applicationId)}`,
        { headers, tags: { kind: 'read', op: 'message_readback' } },
      );
      recordOp('message_readback', listRes);
      const listBody = safeJson(listRes);
      const messages = Array.isArray(listBody?.messages) ? listBody.messages : Array.isArray(listBody?.items) ? listBody.items : [];
      const readbackOk = check(listRes, {
        'message readback 200': (r) => r.status === 200,
        'message readback persisted': () => messages.some((m) => m && m.id === requestId && m.body === msgText),
      });
      if (readbackOk) {
        authReadSuccesses.add(1);
        readbackVerifiedCount.add(1);
      } else {
        readbackFailedCount.add(1);
        unexpectedErrorCount.add(1);
      }
      unexpectedErrorRate.add(!readbackOk);
    }
  }

  // 2c. Offer read-back (validates status, shape, and compensation fields; API expects ?id=)
  if (offerId) {
    const offerRes = http.get(
      `${BASE_URL}/api/v1/engagements/offers/detail?id=${encodeURIComponent(offerId)}`,
      { headers, tags: { kind: 'read', op: 'offer_readback' } },
    );
    recordOp('offer_readback', offerRes);
    const offerBody = safeJson(offerRes);
    const offerOk = check(offerRes, {
      'offer readback 200': (r) => r.status === 200,
      'offer readback shape': () => offerBody !== null && typeof offerBody === 'object' && offerBody.offer != null,
    });
    if (offerOk) authReadSuccesses.add(1);
    else unexpectedErrorCount.add(1);
    unexpectedErrorRate.add(!offerOk);
  }

  sleep(0.5);
}

// Strictly isolated denial traffic: verifies unauthenticated POSTs fail closed with 401/403
// without polluting `kind:write` latency or write success counts.
export function denialProbe() {
  const res = http.post(
    `${BASE_URL}/api/v1/community/posts`,
    JSON.stringify({ body: 'k6-unauth-denial-probe' }),
    {
      headers: { 'content-type': 'application/json' },
      tags: { kind: 'denial', op: 'unauth_post_denial' },
      responseCallback: http.expectedStatuses(401, 403),
    },
  );
  const denied = check(res, {
    'denial returns 401 or 403': (r) => r.status === 401 || r.status === 403,
  });
  if (denied) denialExpectedCount.add(1);
  else {
    unexpectedErrorCount.add(1);
    unexpectedErrorRate.add(1);
  }
  sleep(1);
}

// Default export retained so simple `k6 run` invocations behave deterministically.
export default function () {
  authenticatedJourney();
}

function metricP(metrics, name, stat) {
  const val = metrics?.[name]?.values?.[stat];
  return Number.isFinite(val) ? Number(val.toFixed(2)) : null;
}

function metricCount(metrics, name) {
  const val = metrics?.[name]?.values?.count;
  return Number.isFinite(val) ? val : 0;
}

function metricRate(metrics, name) {
  const val = metrics?.[name]?.values?.rate;
  return Number.isFinite(val) ? Number(val.toFixed(6)) : 0;
}

// Preflight cardinality verification helper: call before trusting a DATA_SCALE label.
export function verifyFixtureCardinality({
  expectedDataScale = DATA_SCALE,
  expectedAccounts = ACCOUNT_POOL_SIZE,
  expectedProductions = PRODUCTION_COUNT,
  actualAccounts = Number(__ENV.MANFUND_OBSERVED_ACCOUNTS || SESSION_FIXTURES.length),
  actualProductions = Number(__ENV.MANFUND_OBSERVED_PRODUCTIONS || 0),
  baselineOpportunities = Number(__ENV.MANFUND_BASELINE_OPPORTUNITIES || 0),
  actualOpportunities = Number(__ENV.MANFUND_OBSERVED_OPPORTUNITIES || 0),
} = {}) {
  const issues = [];
  if (actualAccounts < expectedAccounts) issues.push(`accounts:${actualAccounts}<${expectedAccounts}`);
  if (actualProductions < expectedProductions) issues.push(`productions:${actualProductions}<${expectedProductions}`);
  if (expectedDataScale === '10x') {
    if (!(baselineOpportunities > 0)) issues.push('missing_baseline_opportunities');
    else if (actualOpportunities < baselineOpportunities * 10) {
      issues.push(`opportunities:${actualOpportunities}<${baselineOpportunities * 10}`);
    }
  }
  return { ok: issues.length === 0, expectedDataScale, issues };
}

export function handleSummary(data) {
  const metrics = data?.metrics || {};
  const ops = [
    'health_live',
    'transparency',
    'trends',
    'draft_save',
    'message_send',
    'message_readback',
    'offer_readback',
  ];
  const perOperation = {};
  for (const op of ops) {
    perOperation[op] = {
      p50Ms: metricP(metrics, `op_duration_${op}_ms`, 'med'),
      p95Ms: metricP(metrics, `op_duration_${op}_ms`, 'p(95)'),
      avgBytes: metricP(metrics, `op_size_${op}_bytes`, 'avg'),
      p95Bytes: metricP(metrics, `op_size_${op}_bytes`, 'p(95)'),
    };
  }

  let externalTelemetry = null;
  if (__ENV.MANFUND_TELEMETRY_SNAPSHOT_JSON) {
    try {
      externalTelemetry = JSON.parse(__ENV.MANFUND_TELEMETRY_SNAPSHOT_JSON);
    } catch {
      externalTelemetry = null;
    }
  }

  const readP95Ms = metricP(metrics, 'http_req_duration{kind:read}', 'p(95)');
  const writeP95Ms = metricP(metrics, 'http_req_duration{kind:write}', 'p(95)');
  const writeSuccessCount = metricCount(metrics, 'auth_write_success_count');
  const unexpectedErrRate = metricRate(metrics, 'unexpected_error_rate');
  const coreRouteMedianMs = externalTelemetry?.coreRouteMedianMs ?? null;

  const summary = {
    scenario: {
      baseUrl: BASE_URL,
      dataScale: DATA_SCALE,
      accountPoolSize: ACCOUNT_POOL_SIZE,
      productionCount: PRODUCTION_COUNT,
      sessionFixturesCount: SESSION_FIXTURES.length,
      requireAuthWrites: REQUIRE_AUTH_WRITES,
      coldStartSeparated: true,
      uploadAndProviderLatencySeparated: true,
    },
    totals: {
      authWriteAttempts: metricCount(metrics, 'auth_write_attempt_count'),
      authWriteSuccesses: writeSuccessCount,
      authWriteSuccessRate: metricRate(metrics, 'auth_write_success_rate'),
      authReadSuccesses: metricCount(metrics, 'auth_read_success_count'),
      readbackVerified: metricCount(metrics, 'auth_readback_verified_count'),
      readbackFailed: metricCount(metrics, 'auth_readback_failed_count'),
      readbackSkipped: metricCount(metrics, 'auth_readback_skipped_count'),
      denialExpected: metricCount(metrics, 'denial_expected_count'),
      unexpectedErrors: metricCount(metrics, 'unexpected_error_count'),
      unexpectedErrorRate: unexpectedErrRate,
    },
    perOperation,
    infrastructure: {
      cpuPct: externalTelemetry?.cpuPct ?? null,
      memoryRssMb: externalTelemetry?.memoryRssMb ?? null,
      dbConnectionWaitMs: externalTelemetry?.dbConnectionWaitMs ?? null,
      workerQueueAgeMs: externalTelemetry?.workerQueueAgeMs ?? null,
      realtimeLagMs: externalTelemetry?.realtimeLagMs ?? null,
      coreRouteMedianMs,
    },
    pdfP44Targets: {
      warmReadP95Under500Ms: readP95Ms !== null ? readP95Ms < 500 : null,
      writeP95Under800Ms: writeP95Ms !== null && writeSuccessCount > 0 ? writeP95Ms < 800 : false,
      unexpectedErrorRateUnder1Pct: unexpectedErrRate < 0.01,
      zeroSuccessWritesBlocked: writeSuccessCount > 0 || !REQUIRE_AUTH_WRITES,
      coreRouteMedianUnder3000Ms: coreRouteMedianMs !== null ? coreRouteMedianMs < 3000 : null,
    },
  };

  return {
    stdout: JSON.stringify(summary, null, 2) + '\n',
  };
}
