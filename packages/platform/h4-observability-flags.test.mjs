import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTraceContext,
  createTracer,
  formatTraceparent,
  HttpMetricsRegistry,
  normalizeMetricRoute,
  parseTraceparent,
} from './telemetry.mjs';
import {
  createErrorTracker,
  formatSentryEnvelope,
  parseErrorTrackerDsn,
} from './error-tracking.mjs';
import {
  computeRolloutBucket,
  createPgFeatureFlagsStore,
  FeatureFlags,
} from './feature-flags.mjs';
import {
  classifyMigrationForBlueGreen,
  executeBlueGreenSwap,
  planBlueGreenSwap,
} from '../../infra/deploy/blue-green-swap.mjs';
import {
  buildBackupManifest,
  evaluateBackupSla,
  RPO_SLA_SECONDS,
  RTO_SLA_MS,
} from '../../tools/backup-verify.mjs';
import { runChaosScenarios } from '../../tools/chaos-harness.mjs';

test('H4 telemetry: W3C traceparent parsing, formatting & low-cardinality route normalization', () => {
  const valid = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const parsed = parseTraceparent(valid);
  assert.deepEqual(parsed, {
    version: '00',
    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
    spanId: '00f067aa0ba902b7',
    flags: '01',
    sampled: true,
  });
  assert.equal(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'), null);
  assert.equal(parseTraceparent('ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'), null);

  const ctx = createTraceContext({ traceparent: valid });
  assert.equal(ctx.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
  assert.equal(ctx.parentSpanId, '00f067aa0ba902b7');
  assert.notEqual(ctx.spanId, ctx.parentSpanId);
  assert.match(formatTraceparent({ traceId: ctx.traceId, sampled: false }), /^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-00$/);

  assert.equal(
    normalizeMetricRoute('/api/v1/engagements/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/docs/42?token=secret'),
    '/api/v1/engagements/:id/docs/:num',
  );
  assert.equal(
    normalizeMetricRoute('/api/v1/auth/verify/abcdefghijklmnopqrstuvwxyz123456'),
    '/api/v1/auth/verify/:token',
  );
});

test('H4 telemetry: HttpMetricsRegistry computes Prometheus buckets & PDF p95 SLO summary', () => {
  const reg = new HttpMetricsRegistry();
  for (let i = 0; i < 19; i += 1) {
    reg.observe({ method: 'GET', route: '/api/v1/community/feed', status: 200, durationMs: 40 });
  }
  reg.observe({ method: 'GET', route: '/api/v1/community/feed', status: 200, durationMs: 600 });
  reg.observe({ method: 'POST', route: '/api/v1/community/posts', status: 201, durationMs: 120 });
  reg.observe({ method: 'POST', route: '/api/v1/community/posts', status: 500, durationMs: 250 });

  const slo = reg.getSloSummary();
  assert.equal(slo.totalRequests, 22);
  assert.equal(slo.totalServerErrors, 1);
  assert.equal(slo.readP95Ms, 40);
  assert.equal(slo.sloTargets.readBudgetMet, true);
  assert.equal(slo.sloTargets.writeBudgetMet, true);
  assert.equal(slo.sloTargets.errorBudgetMet, false);

  const text = reg.formatPrometheus();
  assert.match(text, /# TYPE manfund_http_request_duration_seconds histogram\n/);
  assert.doesNotMatch(text, /# TYPE manfund_http_request_duration_seconds_bucket/);
  assert.match(text, /manfund_http_request_duration_seconds_bucket\{[^}]*le="0.5"/);
  assert.match(text, /manfund_http_request_duration_seconds_bucket\{[^}]*le="\+Inf"/);
  assert.match(text, /manfund_http_request_duration_seconds_sum\{/);
  assert.match(text, /manfund_http_request_duration_seconds_count\{/);
  assert.match(text, /manfund_http_read_p95_ms 40/);
});

test('H4 telemetry: tracer drops safely when unset and blocks non-allowlisted OTLP egress', async () => {
  const tracerUnset = createTracer({ serviceName: 'test-svc', otlpEndpoint: '' });
  const sp = tracerUnset.startSpan('db.query', { attributes: { password: 'secret-value' } });
  assert.equal(sp.attributes.password, '[REDACTED]');
  sp.end();
  const res1 = await tracerUnset.flush();
  assert.equal(res1.skipped, true);
  assert.equal(res1.reason, 'OTLP_ENDPOINT_UNSET');

  let called = false;
  const tracerBlocked = createTracer({
    serviceName: 'test-svc',
    otlpEndpoint: 'http://169.254.169.254/v1/traces',
    fetchImpl: async () => { called = true; return { ok: true, status: 200 }; },
  });
  tracerBlocked.startSpan('probe').end();
  const res2 = await tracerBlocked.flush();
  assert.equal(res2.skipped, true);
  assert.equal(called, false);
});

test('H4 error tracking: GlitchTip DSN parse, secret redaction, dedupe & local fallback', async () => {
  const dsnInfo = parseErrorTrackerDsn('https://abc123@glitchtip.example.invalid/42');
  assert.equal(dsnInfo?.envelopeUrl, 'https://glitchtip.example.invalid/api/42/envelope/');
  assert.equal(dsnInfo?.hostname, 'glitchtip.example.invalid');
  const ipv6Dsn = parseErrorTrackerDsn('http://abc123@[::1]:8000/42');
  assert.equal(ipv6Dsn?.hostname, '[::1]');
  assert.equal(parseErrorTrackerDsn('ftp://bad/1'), null);

  let clock = 1000;
  const tracker = createErrorTracker({
    service: 'manfund-api',
    dsn: '',
    knownSecrets: ['SUPER_SECRET_XYZ'],
    dedupeWindowMs: 5000,
    nowFn: () => clock,
  });

  const first = await tracker.captureException(new Error('Failed token=SUPER_SECRET_XYZ Bearer eyJhbGciOi'), {
    route: '/api/v1/auth/session',
    extra: { email: 'user@example.invalid' },
  });
  assert.equal(first.captured, true);
  assert.equal(first.delivered, 'local-sink');

  const dup = await tracker.captureException(new Error('Failed token=SUPER_SECRET_XYZ Bearer eyJhbGciOi'), {
    route: '/api/v1/auth/session',
  });
  assert.equal(dup.deduplicated, true);

  const [ev] = tracker.getLocalEvents();
  assert.doesNotMatch(JSON.stringify(ev), /SUPER_SECRET_XYZ/);
  assert.doesNotMatch(JSON.stringify(ev), /user@example\.invalid/);

  const envelope = formatSentryEnvelope(dsnInfo, ev);
  assert.equal(envelope.trim().split('\n').length, 3);
  clock += 6000;
  const afterWindow = await tracker.captureException(new Error('Failed token=SUPER_SECRET_XYZ Bearer eyJhbGciOi'), {
    route: '/api/v1/auth/session',
  });
  assert.equal(afterWindow.captured, true);
});

test('H4 feature flags: percentage rollout, targeting, TTL cache & fail-closed PG outage', async () => {
  const flags = new FeatureFlags({ config: {}, environment: 'staging' });
  flags.setFlag({
    actorId: 'op1',
    isOperator: true,
    flag: 'beta_editor',
    enabled: true,
    rolloutPercent: 0,
    targetActors: ['alice'],
    targetGroups: ['pilot-testers'],
  });
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: false, actorId: 'alice' }), false);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'alice' }), true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'bob', groups: ['pilot-testers'] }), true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'bob', groups: [] }), false);

  const b1 = computeRolloutBucket('beta_editor', 'creator-42');
  assert.equal(b1, computeRolloutBucket('beta_editor', 'creator-42'));
  assert.ok(b1 >= 0 && b1 < 100);

  let queries = 0;
  let now = 1000;
  const store = createPgFeatureFlagsStore({
    environment: 'staging',
    ttlMs: 10_000,
    nowFn: () => now,
    pool: {
      query: async () => {
        queries += 1;
        return {
          rows: [{ flag_key: 'dark_mode', enabled: true, rollout_percent: 100, target_actors: [], target_groups: [] }],
        };
      },
    },
  });
  assert.equal(await store.canAccess({ flag: 'dark_mode', isAuthorized: true }), true);
  assert.equal(await store.canAccess({ flag: 'dark_mode', isAuthorized: true }), true);
  assert.equal(queries, 1);
  now += 15_000;
  assert.equal(await store.canAccess({ flag: 'dark_mode', isAuthorized: true }), true);
  assert.equal(queries, 2);

  const failingStore = createPgFeatureFlagsStore({
    environment: 'production',
    pool: { query: async () => { throw new Error('DB_DOWN'); } },
  });
  assert.equal(await failingStore.canAccess({ flag: 'dark_mode', isAuthorized: true }), false);
});

test('H4 blue-green swap, expand-contract hazard detection & rollback planner', async () => {
  assert.equal(classifyMigrationForBlueGreen('CREATE TABLE mf_platform.x (id uuid);').expandSafe, true);
  const hazard = classifyMigrationForBlueGreen('ALTER TABLE mf_identity.account DROP COLUMN legacy_x;');
  assert.equal(hazard.expandSafe, false);
  assert.deepEqual(hazard.hazards, ['DROP_COLUMN']);

  assert.equal(planBlueGreenSwap({ activeColor: 'blue', candidateHealthy: true, smokeChecksPassed: true }).activeColor, 'green');
  assert.equal(planBlueGreenSwap({ activeColor: 'blue', candidateHealthy: false, smokeChecksPassed: true }).action, 'ROLLBACK');

  let swapped = false;
  let rolledBack = false;
  const resFail = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'http://candidate.local',
    schemaSql: 'CREATE INDEX idx_safe ON t(a);',
    fetchImpl: async url => ({ ok: url.endsWith('/live'), status: url.endsWith('/live') ? 200 : 503 }),
    onSwap: async () => { swapped = true; },
    onRollback: async () => { rolledBack = true; },
  });
  assert.equal(resFail.action, 'ROLLBACK');
  assert.equal(swapped, false);
  assert.equal(rolledBack, true);
});

test('H4 backup SLA verification (RTO/RPO 24h) & chaos harness', async () => {
  const dump = Buffer.from('synthetic-pg-dump-payload');
  const nowMs = Date.parse('2026-12-29T10:00:00Z');
  const manifest = buildBackupManifest({ backupId: 'bkp-1', buffer: dump, createdAt: '2026-12-29T09:00:00Z' });
  const okRes = evaluateBackupSla({ manifest, actualBytes: dump, rtoMs: 2500, nowMs, tombstonesApplied: 2 });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.rpoSeconds, 3600);

  const tamperRes = evaluateBackupSla({ manifest, actualBytes: Buffer.from('tampered'), rtoMs: 2500, nowMs });
  assert.equal(tamperRes.ok, false);
  assert.equal(tamperRes.reason, 'DIGEST_MISMATCH');

  const rtoBad = evaluateBackupSla({ manifest, actualBytes: dump, rtoMs: RTO_SLA_MS + 1, nowMs });
  assert.equal(rtoBad.ok, false);
  assert.equal(rtoBad.reason, 'RTO_SLA_EXCEEDED');

  const rpoBad = evaluateBackupSla({ manifest, actualBytes: dump, rtoMs: 100, nowMs: nowMs + (RPO_SLA_SECONDS * 1000) + 1000 });
  assert.equal(rpoBad.ok, false);
  assert.equal(rpoBad.reason, 'RPO_SLA_EXCEEDED');

  const chaos = await runChaosScenarios();
  assert.equal(chaos.ok, true, JSON.stringify(chaos.results));
  assert.equal(chaos.results.length, 4);
});
