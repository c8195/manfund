import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { localPostgres } from '../db/local-postgres.mjs';
import { postgresGovernance } from '../packages/governance/postgres-governance.mjs';

/**
 * AT-MF-181 / T13: Zero-new-dependency Node 26 synthetic load benchmark.
 * Compares warm vs cold workloads at 10 and 30 concurrent synthetic sessions.
 * Does NOT claim support for thousands of users from a local run.
 */
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runWave(pool, concurrency, route, method) {
  const latencies = [];
  let errors = 0;
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    const t0 = performance.now();
    try {
      const [status] = await postgresGovernance(pool, { route, method });
      if (status >= 500) errors += 1;
    } catch {
      errors += 1;
    }
    latencies.push(performance.now() - t0);
  }));
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  latencies.sort((a, b) => a - b);
  return { concurrency, errors, elapsedMs, p50Ms: percentile(latencies, 50), p95Ms: percentile(latencies, 95) };
}

const cleanups = [];
try {
  const db = await localPostgres({ after: fn => cleanups.push(fn) }, { auth: true });
  const pool = new Pool({ ...db.authPool.options, max: 10 });
  cleanups.push(() => pool.end());
  cleanups.push(() => db.pool.end());

  const cold10 = await runWave(pool, 10, 'transparency', 'GET');
  const warm10 = await runWave(pool, 10, 'transparency', 'GET');
  const cold30 = await runWave(pool, 30, 'transparency', 'GET');
  const warm30 = await runWave(pool, 30, 'transparency', 'GET');

  const report = {
    check: 'AT-MF-181 / T13 synthetic local load benchmark (10 vs 30 concurrent requests)',
    checkedUtc: new Date().toISOString(),
    caveat: 'Local single-machine PostgreSQL 19 benchmark only. Does NOT prove multi-thousand-user production capacity.',
    workloads: { cold10, warm10, cold30, warm30 },
  };
  writeFileSync(resolve('docs/evidence/B08-load-benchmark.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (cold10.errors || warm10.errors || cold30.errors || warm30.errors) process.exitCode = 1;
} finally {
  for (const fn of cleanups.reverse()) await fn();
}
