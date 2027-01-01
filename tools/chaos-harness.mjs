import { CircuitBreaker } from '../packages/platform/circuit-breaker.mjs';
import { createValkeyCacheClient } from '../packages/platform/cache-valkey.mjs';
import { createPgFeatureFlagsStore } from '../packages/platform/feature-flags.mjs';
import { pathToFileURL } from 'node:url';

/**
 * Disposable in-process chaos / fault-injection harness (H4 — #123).
 * Verifies graceful degradation with zero live infra mutations.
 */
export async function runChaosScenarios() {
  const results = [];

  // 1. Valkey unavailable -> degrades cleanly to local L1 LRU cache
  const cache = createValkeyCacheClient({ url: '' });
  try {
    const cacheVal = await cache.getOrSet('chaos:k1', async () => ({ ok: true }), { ttlMs: 1_000 });
    const cachedHit = await cache.get('chaos:k1');
    results.push({
      scenario: 'valkey_unavailable_l1_fallback',
      pass: cache.hasValkey === false && cacheVal?.ok === true && cachedHit?.ok === true,
    });
  } finally {
    await cache.close();
  }

  // 2. Webhook 5xx burst -> circuit breaker trips OPEN and short-circuits
  const breaker = new CircuitBreaker({
    name: 'chaos-webhook',
    failureThreshold: 2,
    volumeThreshold: 2,
    errorThresholdPercentage: 50,
    resetTimeoutMs: 60_000,
    timeoutMs: 250,
  });
  let failures = 0;
  for (let i = 0; i < 3; i += 1) {
    try {
      await breaker.execute(async () => {
        if (i < 2) throw new Error('UPSTREAM_503');
        return 'ok';
      });
    } catch {
      failures += 1;
    }
  }
  results.push({
    scenario: 'webhook_5xx_breaker_opens',
    pass: breaker.getState() === 'OPEN' && failures >= 3,
  });

  // 3. PG feature-flag outage -> fails closed (never silently enables restricted flags)
  const flagStore = createPgFeatureFlagsStore({
    pool: { query: async () => { throw new Error('PG_CONNECTION_LOST'); } },
    environment: 'production',
  });
  const allowed = await flagStore.canAccess({ flag: 'adr012_financial_execution', isAuthorized: true });
  results.push({
    scenario: 'pg_blip_feature_flags_fail_closed',
    pass: allowed === false,
  });

  // 4. ClamAV timeout -> breaker rejects fast without hanging worker lane
  const clamBreaker = new CircuitBreaker({
    name: 'chaos-clamav',
    failureThreshold: 1,
    volumeThreshold: 1,
    timeoutMs: 30,
    resetTimeoutMs: 60_000,
  });
  let timedOut = false;
  try {
    await clamBreaker.execute(async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
      return 'clean';
    });
  } catch (err) {
    timedOut = String(err?.message || '').toUpperCase().includes('TIMEOUT') || err?.code === 'CIRCUIT_TIMEOUT';
  }
  results.push({
    scenario: 'clamav_timeout_fail_closed',
    pass: timedOut,
  });

  const allPassed = results.every(r => r.pass);
  return { ok: allPassed, results };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const report = await runChaosScenarios();
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}
