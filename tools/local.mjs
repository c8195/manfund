import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { localPostgres } from '../db/local-postgres.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { processNextUpload } from '../packages/uploads/postgres-worker.mjs';

async function reserveLoopbackPort(requestedPort, label) {
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid ${label} port`);
  }
  const reservation = createServer().listen(requestedPort, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  return port;
}

const root = fileURLToPath(new URL('../', import.meta.url));
const cleanup = [];
let closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    let failed = false;
    for (const fn of cleanup.reverse()) {
      try { await fn(); } catch { failed = true; }
    }
    if (failed) throw new Error('Local cleanup failed');
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { void close().catch(() => { process.exitCode = 1; }); });
}

try {
  const checking=process.argv.includes('--studio-check') || process.argv.includes('--check');
  const storageRoot=checking?undefined:process.env.MANFUND_LOCAL_DATA || join(process.env.LOCALAPPDATA || homedir(),'MAN-FUND','local-db');
  const fixture = await localPostgres({ after(fn) { cleanup.push(fn); } }, { auth: true, storageRoot });
  if(storageRoot) console.log('Saved local synthetic PostgreSQL data: '+storageRoot);
  // One bounded scan at a time. Scan failure leaves the object private for retry.
  let scanning = false;
  let pendingScan = Promise.resolve();
  const scanTimer = setInterval(() => {
    if (scanning) return;
    scanning = true;
    pendingScan = processNextUpload(fixture.workerPool)
      .then(res => { if (res?.status && res.status !== 'IDLE') console.error('[local-scan]', res.status, res.reason ?? ''); })
      .catch(err => { console.error('[local-scan]', err?.code ?? err?.message ?? 'ERROR'); })
      .finally(() => { scanning = false; });
  }, 5000);
  cleanup.push(async () => { clearInterval(scanTimer); await pendingScan; });
  // Share per-launch secrets across API and Next.js web workers when not supplied via env (DEF-007).
  if (!process.env.OIDC_COOKIE_SECRET) {
    process.env.OIDC_COOKIE_SECRET = randomBytes(32).toString('base64url');
  }
  if (!process.env.SEARCH_CURSOR_SECRET) {
    process.env.SEARCH_CURSOR_SECRET = randomBytes(32).toString('base64url');
  }
  const oidcBridgeSecret = process.env.OIDC_ISSUER ? randomBytes(32).toString('base64url') : '';
  if (oidcBridgeSecret) {
    process.env.OIDC_BRIDGE_SECRET = oidcBridgeSecret;
    console.log('OIDC bridge enabled for', process.env.OIDC_ISSUER);
  }
  const webPort = await reserveLoopbackPort(Number(process.env.WEB_PORT || 0), 'web');
  const realtimePort = await reserveLoopbackPort(Number(process.env.REALTIME_PORT || 0), 'realtime');
  const realtimeOrigins = Array.from(new Set([
    `http://127.0.0.1:${webPort}`,
    `http://localhost:${webPort}`,
    ...String(process.env.REALTIME_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  ]));
  process.env.REALTIME_ALLOWED_ORIGINS = realtimeOrigins.join(',');
  process.env.REALTIME_PORT = String(realtimePort);

  const api = await startApi({ port: Number(process.env.API_PORT || 0), pool: fixture.pool, authPool: fixture.authPool });
  cleanup.push(() => api.close());
  const apiUrl = await api.getUrl();

  const realtime = await startRealtimeGateway({
    port: realtimePort,
    host: '127.0.0.1',
    allowedOrigins: realtimeOrigins,
    workerPool: fixture.workerPool,
    authPool: fixture.authPool,
    authCheckIntervalMs: 5000,
  });
  cleanup.push(() => realtime.close());
  const realtimeUrl = typeof realtime.getUrl === 'function'
    ? await realtime.getUrl()
    : (realtime.url || `http://127.0.0.1:${realtimePort}`);

  const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(webPort)], {
    cwd: new URL('../apps/web/', import.meta.url),
    env: {
      ...process.env,
      API_PORT: new URL(apiUrl).port,
      REALTIME_PORT: String(realtimePort),
      REALTIME_ALLOWED_ORIGINS: realtimeOrigins.join(','),
      NEXT_TELEMETRY_DISABLED: '1',
      ...(oidcBridgeSecret ? { OIDC_BRIDGE_SECRET: oidcBridgeSecret } : {}),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  cleanup.push(async () => {
    if (web.exitCode === null) { web.kill(); await once(web, 'exit'); }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Web startup timeout')), 20000);
    web.once('error', error => { clearTimeout(timer); reject(error); });
    web.once('exit', code => { clearTimeout(timer); reject(new Error('Web exited ' + code)); });
    web.stdout.on('data', chunk => { if (chunk.toString().includes('Ready in')) { clearTimeout(timer); resolve(); } });
  });
  const checkingRun = process.argv.includes('--studio-check') || process.argv.includes('--check');
  if (checkingRun) {
    const worker = execFileSync(process.execPath, ['apps/worker/dist/main.js'], { cwd: root, timeout: 10000 });
    process.stdout.write(worker);
  } else {
    // P1-05: Run continuous worker polling during interactive local sessions (external providers disabled).
    const pgPort = String(fixture.authPool?.options?.port ?? fixture.pool?.options?.port ?? '');
    const workerProc = spawn(process.execPath, ['apps/worker/dist/main.js', '--poll'], {
      cwd: root,
      env: {
        ...process.env,
        MANFUND_WORKER_MODE: 'poll',
        WORKER_PG_HOST: '127.0.0.1',
        WORKER_PG_PORT: pgPort,
        WORKER_PG_DATABASE: 'manfund_synthetic',
        WORKER_PG_USER: 'mf_processor',
        WORKER_POLL_MS: process.env.WORKER_POLL_MS || '5000',
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    cleanup.push(async () => {
      if (workerProc.exitCode === null) {
        workerProc.kill('SIGTERM');
        await Promise.race([once(workerProc, 'exit'), new Promise(r => setTimeout(r, 4000))]);
      }
    });
  }
  const webUrl = 'http://127.0.0.1:' + webPort;
  const response = await fetch(apiUrl + '/api/v1/health/ready');
  if (response.status !== 200 || (await response.json()).status !== 'ready') throw new Error('API readiness failed');
  const rtHealth = await fetch(realtimeUrl + '/api/v1/realtime/health');
  if (rtHealth.status !== 200 || (await rtHealth.json()).status !== 'ok') throw new Error('Realtime readiness failed');
  const page = await fetch(webUrl);
  if (page.status !== 200 || !(await page.text()).includes('data-ready="true"')) throw new Error('Web readiness failed');
  console.log('MAN-FUND web ' + webUrl);
  console.log('MAN-FUND API ' + apiUrl);
  console.log('MAN-FUND realtime ' + realtimeUrl);
  console.log(`MAN-FUND status: db=READY api=READY realtime=READY web=READY worker=${checkingRun ? 'ONE_SHOT_CHECK' : 'CONTINUOUS_POLL'} uploads=LOCAL_SCAN media=LOCAL_SHARP schedule=ACTIVE delivery=SIMULATED_EXTERNAL_DISABLED`);
  if (process.argv.includes('--studio-check')) {
    try {
      const check = spawn(process.env.STUDIO_PYTHON || 'python', ['-B', 'tools/studio-check.py', webUrl],
        { cwd: root, timeout: 180000, stdio: 'inherit', windowsHide: true });
      const [code] = await once(check, 'exit');
      if (code !== 0) throw new Error('Studio check failed');
    } finally { await close(); }
  } else if (process.argv.includes('--check')) {
    await close();
    console.log('Local B02.1 startup and cleanup PASS');
  } else {
    console.log('Synthetic local data is retained across restarts. Press Ctrl+C to stop.');
  }
} catch (error) {
  if (error instanceof Error && /Saved local database|locked|in use|incompatible|postmaster\.pid/i.test(error.message)) console.error(error.message);
  if (process.argv.includes('--studio-check')) console.error('Studio check failed', error.name);
  await close().catch(() => {});
  console.error('Local startup failed. Check build outputs, PG_BIN and available local ports.');
  process.exitCode = 1;
}
