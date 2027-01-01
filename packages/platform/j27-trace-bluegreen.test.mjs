import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  createTraceContext,
  createTracer,
  normalizeMetricRoute,
} from './telemetry.mjs';
import { WeightedLaneScheduler } from './worker-lane-scheduler.mjs';
import {
  createDisposableBlueGreenRouter,
  executeBlueGreenSwap,
  planBlueGreenSwap,
} from '../../infra/deploy/blue-green-swap.mjs';

test('J27: proxy, API, and worker sources all invoke startSpan with traceparent propagation', () => {
  const proxySrc = readFileSync(resolve('apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const apiSrc = readFileSync(resolve('apps/api/src/bootstrap.ts'), 'utf8');
  const workerSrc = readFileSync(resolve('packages/platform/worker-lane-scheduler.mjs'), 'utf8');

  assert.match(proxySrc, /startSpan\('proxy\.forward'/);
  assert.match(proxySrc, /headers\.traceparent\s*=/);
  assert.match(apiSrc, /startSpan\('api\.http\.request'/);
  assert.match(apiSrc, /res\.setHeader\('traceparent'/);
  assert.match(workerSrc, /startSpan\?\.\('worker\.task\.run'/);
});

test('J27: distributed trace propagates proxy -> API -> worker and redacts secrets in OTLP export', async () => {
  const exportedBatches = [];
  const fakeSecret = 'sk_synthetic_secret_should_never_leak_999';
  const tracer = createTracer({
    serviceName: 'manfund-j27-test',
    otlpEndpoint: 'https://otlp.observability.example.invalid/v1/traces',
    allowedHosts: ['otlp.observability.example.invalid'],
    knownSecrets: [fakeSecret],
    fetchImpl: async (_url, init) => {
      exportedBatches.push(JSON.parse(init.body));
      return new Response('{}', { status: 200 });
    },
  });

  // 1. Proxy span creates root trace context
  const proxyCtx = createTraceContext({});
  const proxySpan = tracer.startSpan('proxy.forward', {
    traceContext: proxyCtx,
    attributes: {
      'http.method': 'POST',
      'http.route': normalizeMetricRoute('/api/v1/hiring/messages/send'),
      authorization: `Bearer ${fakeSecret}`,
      cookie: `mf_session=${fakeSecret}`,
      email: 'alice@example.invalid',
    },
  });

  // 2. API span continues traceparent from proxy
  const apiCtx = createTraceContext({ traceparent: proxyCtx.traceparent });
  const apiSpan = tracer.startSpan('api.http.request', {
    traceContext: apiCtx,
    attributes: {
      'http.method': 'POST',
      'http.route': '/api/v1/hiring/messages/send',
      token: fakeSecret,
    },
  });

  // 3. Worker span runs via WeightedLaneScheduler continuing API traceparent
  const scheduler = new WeightedLaneScheduler({
    lanes: { default: { concurrency: 1, weight: 1, poolMax: 1 } },
    lanePools: { default: {} },
    enablePgQueue: false,
    tracer,
    tasks: [
      {
        name: 'deliver-notification',
        lane: 'default',
        traceContext: createTraceContext({ traceparent: apiCtx.traceparent }),
        run: async (_pool, { traceContext }) => {
          assert.equal(traceContext.traceId, proxyCtx.traceId);
          return { processed: true };
        },
      },
    ],
  });
  await scheduler.runTick();

  apiSpan.end({ code: 1 });
  proxySpan.end({ code: 1 });

  const flushResult = await tracer.flush();
  assert.equal(flushResult.exported, 3);
  assert.equal(exportedBatches.length, 1);

  const spans = exportedBatches[0].resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 3);

  const workerSpan = spans.find((s) => s.name === 'worker.task.run');
  const exportedApi = spans.find((s) => s.name === 'api.http.request');
  const exportedProxy = spans.find((s) => s.name === 'proxy.forward');
  assert.ok(workerSpan && exportedApi && exportedProxy);

  // Full trace continuity and parent-child lineage
  assert.equal(exportedProxy.traceId, proxyCtx.traceId);
  assert.equal(exportedApi.traceId, proxyCtx.traceId);
  assert.equal(exportedApi.parentSpanId, exportedProxy.spanId);
  assert.equal(workerSpan.traceId, proxyCtx.traceId);
  assert.equal(workerSpan.parentSpanId, exportedApi.spanId);

  // Redaction proof: secret/email never appear anywhere in exported OTLP JSON
  const serialized = JSON.stringify(exportedBatches[0]);
  assert.equal(serialized.includes(fakeSecret), false, 'secret leaked in exported span payload');
  assert.equal(serialized.includes('alice@example.invalid'), false, 'email leaked in exported span payload');
  assert.match(serialized, /\[REDACTED\]/);
});

test('J27: disposable loopback router executes swap, previous-version read, abort, and rollback', async (t) => {
  let greenReadyStatus = 503;

  const blueServer = createServer((req, res) => {
    const status = req.url === '/api/v1/health/live' || req.url === '/api/v1/health/ready' ? 200 : 200;
    res.writeHead(status, { 'content-type': 'application/json', 'x-manfund-version': 'v1-blue' });
    res.end(JSON.stringify({ color: 'blue', version: 'v1', path: req.url }));
  });
  const greenServer = createServer((req, res) => {
    const status = req.url === '/api/v1/health/ready' ? greenReadyStatus : 200;
    res.writeHead(status, { 'content-type': 'application/json', 'x-manfund-version': 'v2-green' });
    res.end(JSON.stringify({ color: 'green', version: 'v2', path: req.url }));
  });

  blueServer.listen(0, '127.0.0.1');
  greenServer.listen(0, '127.0.0.1');
  await Promise.all([once(blueServer, 'listening'), once(greenServer, 'listening')]);
  const blueUrl = `http://127.0.0.1:${blueServer.address().port}`;
  const greenUrl = `http://127.0.0.1:${greenServer.address().port}`;

  const router = await createDisposableBlueGreenRouter({ blueUrl, greenUrl, initialColor: 'blue' });
  t.after(async () => {
    await router.close();
    await new Promise((r) => blueServer.close(r));
    await new Promise((r) => greenServer.close(r));
  });

  // 1. Initial traffic goes to blue
  const r1 = await fetch(`${router.baseUrl}/api/v1/hiring/messages`);
  assert.equal(r1.headers.get('x-manfund-routed-color'), 'blue');
  assert.equal(r1.headers.get('x-manfund-version'), 'v1-blue');

  // 2. Unhealthy candidate rolls back and keeps traffic on blue
  const failedPlan = await executeBlueGreenSwap({
    activeColor: router.getActiveColor(),
    candidateBaseUrl: greenUrl,
    schemaSql: 'ALTER TABLE mf_meta.example ADD COLUMN note text;',
    onSwap: router.onSwap,
    onRollback: router.onRollback,
  });
  assert.equal(failedPlan.action, 'ROLLBACK');
  assert.equal(failedPlan.reason, 'SMOKE_CHECK_FAILED');
  assert.equal(router.getActiveColor(), 'blue');

  // 3. Destructive contract migration aborts before drain
  const abortPlan = await executeBlueGreenSwap({
    activeColor: router.getActiveColor(),
    candidateBaseUrl: greenUrl,
    schemaSql: 'ALTER TABLE mf_meta.example DROP COLUMN old_col;',
    onSwap: router.onSwap,
    onRollback: router.onRollback,
  });
  assert.equal(abortPlan.action, 'ABORT');
  assert.equal(abortPlan.reason, 'CONTRACT_MIGRATION_BLOCKED_BEFORE_DRAIN');
  assert.equal(router.getActiveColor(), 'blue');

  // 4. Healthy green candidate with expand-safe SQL swaps traffic to green (verified via router)
  greenReadyStatus = 200;
  const swapPlan = await executeBlueGreenSwap({
    activeColor: router.getActiveColor(),
    candidateBaseUrl: greenUrl,
    schemaSql: 'ALTER TABLE mf_meta.example ADD COLUMN note text;',
    expectedArtifactId: 'v2-green',
    router,
  });
  assert.equal(swapPlan.action, 'SWAP');
  assert.equal(swapPlan.switched, true);
  assert.equal(swapPlan.state, 'SWITCHED');
  assert.equal(swapPlan.observedColor, 'green');
  assert.equal(swapPlan.observedArtifactId, 'v2-green');
  assert.equal(router.getActiveColor(), 'green');

  const r2 = await fetch(`${router.baseUrl}/api/v1/hiring/messages`);
  assert.equal(r2.headers.get('x-manfund-routed-color'), 'green');
  assert.equal(r2.headers.get('x-manfund-version'), 'v2-green');

  // 5. Previous-version read pinned to blue still succeeds during expand phase
  const rPrev = await fetch(`${router.baseUrl}/api/v1/hiring/messages`, {
    headers: { 'x-manfund-pin-color': 'blue' },
  });
  assert.equal(rPrev.status, 200);
  assert.equal(rPrev.headers.get('x-manfund-routed-color'), 'blue');
  assert.equal(rPrev.headers.get('x-manfund-version'), 'v1-blue');

  // 6. Manual rollback restores active traffic to blue and reconciles stats
  const rbPlan = planBlueGreenSwap({ activeColor: 'blue', rollbackRequested: true });
  await router.onRollback(rbPlan);
  const r3 = await fetch(`${router.baseUrl}/api/v1/hiring/messages`);
  assert.equal(r3.headers.get('x-manfund-routed-color'), 'blue');

  const stats = router.getStats();
  assert.equal(stats.activeColor, 'blue');
  assert.equal(stats.switchCount, 1);
  assert.equal(stats.rollbackCount, 3);
  assert.equal(stats.requestsByColor.blue, 3);
  assert.equal(stats.requestsByColor.green, 2); // 1 route confirmation probe + 1 explicit read
  assert.equal(stats.swapHistory.length, 4);
});

test('R04: executeBlueGreenSwap fails closed across missing adapter, throwing adapter, stale route, wrong digest, unhealthy candidate, bad smoke, failed rollback, and successful rollback', async (t) => {
  const okFetch = async (url) => {
    if (String(url).includes('/health/live')) {
      return new Response(JSON.stringify({ status: 'live', artifactId: 'sha-v2' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/health/ready')) {
      return new Response(JSON.stringify({ status: 'ready', artifactId: 'sha-v2' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  // 1. Missing router adapter MUST throw / fail closed (never switched: true)
  await assert.rejects(
    () => executeBlueGreenSwap({ candidateBaseUrl: 'https://invalid.invalid', fetchImpl: okFetch }),
    /ROUTER_ADAPTER_REQUIRED/,
  );

  // 2. Pure planBlueGreenSwap remains pure and does not execute routing
  const purePlan = planBlueGreenSwap({ activeColor: 'blue', candidateHealthy: true, smokeChecksPassed: true, schemaExpandedOnly: true });
  assert.equal(purePlan.action, 'SWAP');
  assert.equal(purePlan.targetColor, 'green');
  assert.equal(purePlan.switched, true);

  // 3. Throwing swap adapter triggers rollback and returns switched=false
  let rollbackCalled = false;
  const throwRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => { throw new Error('EDGE_API_TIMEOUT'); },
    onRollback: async () => { rollbackCalled = true; },
    observeRoute: async () => ({ color: 'blue', artifactId: 'sha-v1', status: 200 }),
  });
  assert.equal(throwRes.switched, false);
  assert.equal(throwRes.reason, 'SWAP_ADAPTER_FAILED');
  assert.equal(rollbackCalled, true);
  assert.equal(throwRes.state, 'ROLLED_BACK');
  assert.equal(throwRes.operatorAlert, false);

  // 4. Stale route: onSwap resolves without changing observed target -> must NOT report switched=true
  const staleRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => {},
    onRollback: async () => {},
    observeRoute: async () => ({ color: 'blue', artifactId: 'sha-v1', status: 200 }),
  });
  assert.equal(staleRes.switched, false);
  assert.equal(staleRes.reason, 'ROUTE_NOT_CONFIRMED');
  assert.equal(staleRes.observedColor, 'blue');
  assert.equal(staleRes.expectedArtifactId, 'sha-v2');
  assert.equal(staleRes.observedArtifactId, 'sha-v1');

  // 5. Wrong artifact digest/ID on candidate -> fail closed & roll back cleanly
  let wrongDigestColor = 'blue';
  const wrongDigestRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2-expected',
    fetchImpl: okFetch,
    onSwap: async () => { wrongDigestColor = 'green'; },
    onRollback: async () => { wrongDigestColor = 'blue'; },
    observeRoute: async () => ({
      color: wrongDigestColor,
      artifactId: wrongDigestColor === 'green' ? 'sha-v9-wrong' : 'sha-v1',
      status: 200,
    }),
  });
  assert.equal(wrongDigestRes.switched, false);
  assert.equal(wrongDigestRes.reason, 'ARTIFACT_MISMATCH');
  assert.equal(wrongDigestRes.state, 'ROLLED_BACK');
  assert.equal(wrongDigestRes.operatorAlert, false);
  assert.equal(wrongDigestRes.expectedArtifactId, 'sha-v2-expected');
  assert.equal(wrongDigestRes.observedArtifactId, 'sha-v1');
  assert.equal(wrongDigestColor, 'blue');

  // 6. Unhealthy candidate (live 503)
  const unhealthyRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    fetchImpl: async () => new Response('down', { status: 503 }),
    onSwap: async () => { throw new Error('must not swap'); },
    onRollback: async () => {},
    observeRoute: async () => ({ color: 'blue', artifactId: 'sha-v1', status: 200 }),
  });
  assert.equal(unhealthyRes.switched, false);
  assert.equal(unhealthyRes.reason, 'CANDIDATE_HEALTH_FAILED');

  // 7. Bad post-switch smoke check -> automatic rollback
  let active = 'blue';
  const badSmokeRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => { active = 'green'; },
    onRollback: async () => { active = 'blue'; },
    observeRoute: async () => ({ color: active, artifactId: active === 'green' ? 'sha-v2' : 'sha-v1', status: active === 'green' ? 500 : 200 }),
  });
  assert.equal(badSmokeRes.switched, false);
  assert.equal(badSmokeRes.reason, 'POST_SWITCH_SMOKE_FAILED');
  assert.equal(badSmokeRes.state, 'ROLLED_BACK');
  assert.equal(active, 'blue');

  // 8. Failed rollback -> explicit UNKNOWN state and operatorAlert=true
  const failedRbRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => { throw new Error('SWAP_BOOM'); },
    onRollback: async () => { throw new Error('ROLLBACK_BOOM'); },
    observeRoute: async () => ({ color: 'unknown', artifactId: null, status: 502 }),
  });
  assert.equal(failedRbRes.switched, false);
  assert.equal(failedRbRes.state, 'UNKNOWN');
  assert.equal(failedRbRes.operatorAlert, true);
  assert.equal(failedRbRes.reason, 'ROLLBACK_FAILED');

  // 8b. Unverified rollback: callback resolves but router returns missing color or 502 -> MUST be UNKNOWN + operatorAlert=true
  const nullColorRbRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => { throw new Error('SWAP_BOOM'); },
    onRollback: async () => {},
    observeRoute: async () => ({ color: null, artifactId: null, status: 502 }),
  });
  assert.equal(nullColorRbRes.switched, false);
  assert.equal(nullColorRbRes.state, 'UNKNOWN');
  assert.equal(nullColorRbRes.operatorAlert, true);
  assert.equal(nullColorRbRes.reason, 'ROLLBACK_FAILED');

  const unhealthyRbRes = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: 'https://candidate.invalid',
    expectedArtifactId: 'sha-v2',
    fetchImpl: okFetch,
    onSwap: async () => { throw new Error('SWAP_BOOM'); },
    onRollback: async () => {},
    observeRoute: async () => ({ color: 'blue', artifactId: 'sha-v1', status: 503 }),
  });
  assert.equal(unhealthyRbRes.switched, false);
  assert.equal(unhealthyRbRes.state, 'UNKNOWN');
  assert.equal(unhealthyRbRes.operatorAlert, true);
  assert.equal(unhealthyRbRes.reason, 'ROLLBACK_FAILED');

  // 9. Successful verified swap via real disposable loopback router
  const blueSrv = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-manfund-version': 'sha-v1' });
    res.end(JSON.stringify({ color: 'blue', artifactId: 'sha-v1' }));
  });
  const greenSrv = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-manfund-version': 'sha-v2' });
    res.end(JSON.stringify({ color: 'green', artifactId: 'sha-v2' }));
  });
  blueSrv.listen(0, '127.0.0.1');
  greenSrv.listen(0, '127.0.0.1');
  await Promise.all([once(blueSrv, 'listening'), once(greenSrv, 'listening')]);
  const router2 = await createDisposableBlueGreenRouter({
    blueUrl: `http://127.0.0.1:${blueSrv.address().port}`,
    greenUrl: `http://127.0.0.1:${greenSrv.address().port}`,
    initialColor: 'blue',
  });
  t.after(async () => {
    await router2.close();
    await new Promise((r) => blueSrv.close(r));
    await new Promise((r) => greenSrv.close(r));
  });
  const okSwap = await executeBlueGreenSwap({
    activeColor: 'blue',
    candidateBaseUrl: router2.getTargetUrl('green'),
    expectedArtifactId: 'sha-v2',
    router: router2,
  });
  assert.equal(okSwap.switched, true);
  assert.equal(okSwap.state, 'SWITCHED');
  assert.equal(okSwap.observedColor, 'green');
  assert.equal(okSwap.expectedArtifactId, 'sha-v2');
  assert.equal(okSwap.observedArtifactId, 'sha-v2');
  assert.equal(okSwap.operatorAlert, false);
});
