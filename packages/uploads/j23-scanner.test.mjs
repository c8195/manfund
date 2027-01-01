import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import sharp from 'sharp';
import { createClamdScanner, scanBufferWithClamd, scanWithConfiguredClamd } from './clamd-client.mjs';
import { processMediaBuffer, scanForEicarOrMalware } from './media-processor.mjs';
import { processNextRichMedia } from './media-worker.mjs';
import { processNextUpload } from './postgres-worker.mjs';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// Split base64 so the contiguous EICAR test string is never stored verbatim in the repo.
const EICAR_B64_PARTS = [
  'WDVPIVAlQEFQWzRc',
  'UFpYNTQoUF4pN0ND',
  'KTd9JEVJQ0FSLVNU',
  'QU5EQVJELUFOVElW',
  'SVJVUy1URVNULUZJ',
  'TEUhJEgrSCo=',
];
const eicarBytes = () => Buffer.from(EICAR_B64_PARTS.join(''), 'base64');

async function makePngBuffer() {
  return sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 24, g: 130, b: 200 } },
  }).png().toBuffer();
}

async function startMockClamd(t, handler) {
  const stats = { connections: 0, scans: 0 };
  const server = net.createServer((socket) => {
    stats.connections += 1;
    const chunks = [];
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length >= 14 && buf.subarray(0, 10).toString('ascii') === 'zINSTREAM\0') {
        if (buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
          stats.scans += 1;
          handler(socket, buf);
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { port: server.address().port, stats };
}

async function getDeadPort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

function withSavedEnv(keys, fn) {
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
}

function makeUploadPool(bytes, { id = 'obj-j23-1', portfolioId = 'pf-j23-1' } = {}) {
  const queries = [];
  return {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql.includes('AS ok')) return { rows: [{ ok: true }] };
          if (sql.includes('SKIP LOCKED')) {
            return {
              rows: [{
                id,
                portfolio_id: portfolioId,
                private_bytes: bytes,
                original_sha256: sha256(bytes),
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
}

function makeRichMediaPool(bytes, { mediaId = '91000000-0000-4000-8000-000000000001' } = {}) {
  const queries = [];
  return {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql.includes("session_user = 'mf_processor'")) return { rows: [{ ok: true }] };
          if (sql.includes('claim_next_rich_media')) {
            return {
              rows: [{
                claimed: {
                  mediaId,
                  mimeType: 'image/png',
                  mediaKind: 'image',
                  filename: 'fixture.png',
                  storageBackend: 'pg',
                  quarantineBytesBase64: bytes.toString('base64'),
                  originalSha256: sha256(bytes),
                },
              }],
            };
          }
          if (sql.includes('release_rich_media_claim')) return { rows: [{ released: true }] };
          if (sql.includes('complete_rich_media')) return { rows: [{ ok: true }] };
          if (sql.includes('set_rich_media_variants')) return { rows: [{ ok: true }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
}

test('J23 static wiring: worker injects clamd into both paths and compose isolates clamd without docker.sock', () => {
  const mainTs = readFileSync(new URL('../../apps/worker/src/main.ts', import.meta.url), 'utf8');
  const bareUploadCalls = [...mainTs.matchAll(/processNextUpload\(\s*[^,)]+\s*\)/g)];
  assert.equal(bareUploadCalls.length, 0, 'apps/worker/src/main.ts must never call processNextUpload without scanner');
  const injectedUploadCalls = [...mainTs.matchAll(/processNextUpload\([^,]+,\s*uploadScanner\)/g)];
  assert.equal(injectedUploadCalls.length, 2, 'both upload task and queue handler must inject uploadScanner');
  assert.match(mainTs, /allowInProcess:\s*false/);
  assert.match(mainTs, /scanner:\s*richMediaScanner/);
  assert.match(mainTs, /scannerConfigured:\s*Boolean\(clamdScanner\)/);

  const dockerfileWorker = readFileSync(new URL('../../infra/docker/Dockerfile.worker', import.meta.url), 'utf8');
  assert.doesNotMatch(dockerfileWorker, /docker\.sock|docker-cli|apk add.*docker/i);

  const composeRaw = readFileSync(new URL('../../docker-compose.staging.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(composeRaw, /docker\.sock/i);
  assert.doesNotMatch(composeRaw, /privileged:\s*true/i);

  const rendered = execFileSync('docker', ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'], {
    cwd: new URL('../..', import.meta.url),
    env: {
      ...process.env,
      MANFUND_PUBLIC_HOST: 'staging.example.invalid',
      MANFUND_ADMIN_HOST: 'admin.staging.example.invalid',
      POSTGRES_USER: 'pguser',
      POSTGRES_PASSWORD: 'pgpassword-placeholder',
      KC_DB_URL: 'jdbc:postgresql://postgres:5432/keycloak_staging',
      KC_DB_USERNAME: 'kc-db-user',
      KC_DB_PASSWORD: 'kc-db-password-placeholder',
      KC_HOSTNAME: 'auth.staging.example.invalid',
      KC_BOOTSTRAP_ADMIN_USERNAME: 'kc-admin',
      KC_BOOTSTRAP_ADMIN_PASSWORD: 'kc-password-placeholder',
      MANFUND_PUBLIC_ORIGIN: 'https://staging.example.invalid',
      DATABASE_URL: 'postgres://api@postgres:5432/manfund_staging',
      WORKER_DATABASE_URL: 'postgres://mf_processor@postgres:5432/manfund_staging',
      OIDC_COOKIE_SECRET: 'cookie-placeholder-32-bytes-minimum',
      OIDC_ISSUER: 'https://auth.staging.example.invalid/realms/manfund',
      OIDC_BRIDGE_SECRET: 'bridge-placeholder-32-bytes-minimum',
      MANFUND_VAULT_BLOB_KEY: 'vault-key-placeholder-32-bytes-min',
      S3_ACCESS_KEY_ID: 's3-ak-placeholder',
      S3_SECRET_ACCESS_KEY: 's3-sk-placeholder',
      S3_QUARANTINE_BUCKET: 'mf-quarantine',
      S3_DERIVATIVES_BUCKET: 'mf-derivatives',
      METRICS_BEARER_TOKEN: 'metrics-placeholder-token',
    },
    encoding: 'utf8',
  });
  const cfg = JSON.parse(rendered);
  assert.ok(cfg.services.clamd, 'staging compose must define clamd service');
  assert.equal(cfg.services.clamd.ports, undefined, 'clamd must not publish host ports');
  assert.deepEqual(Object.keys(cfg.services.clamd.networks || {}), ['manfund_internal']);
  assert.match(cfg.services.clamd.image, /clamav\/clamav@sha256:/);
  assert.equal(cfg.services.clamd.environment.CLAMAV_NO_FRESHCLAMD, 'true');
  assert.deepEqual(cfg.services.clamd.healthcheck.test, ['CMD-SHELL', 'clamdcheck.sh']);
  assert.equal(cfg.services.worker.environment.CLAMD_HOST, 'clamd');
  assert.equal(cfg.services.worker.environment.CLAMD_PORT, '3310');
  assert.equal(cfg.services.worker.depends_on.clamd.condition, 'service_healthy');
  assert.equal(cfg.services.keycloak.environment.KC_HTTP_ENABLED, 'true', 'Keycloak 26 behind Caddy HTTP proxy must set KC_HTTP_ENABLED=true');
  assert.doesNotMatch(rendered, /docker\.sock/i);
  assert.ok(cfg.volumes.clamav_db, 'clamav_db volume must be declared');
});

test('J23 release profiles never fall back to Docker CLI or in-process EICAR check when clamd is missing', async () => {
  const png = await makePngBuffer();
  await withSavedEnv(['MANFUND_MODE', 'MANFUND_ENV', 'CLAMD_HOST', 'CLAMD_PORT', 'CLAMD_URL', 'PATH'], async () => {
    delete process.env.CLAMD_HOST;
    delete process.env.CLAMD_PORT;
    delete process.env.CLAMD_URL;
    process.env.PATH = '';

    for (const mode of ['staging', 'pilot', 'production', 'live', 'prod']) {
      process.env.MANFUND_MODE = mode;
      delete process.env.MANFUND_ENV;

      const configured = await scanWithConfiguredClamd(png);
      assert.equal(configured.verdict, 'PENDING_SCAN');
      assert.equal(configured.reason, 'SCANNER_NOT_CONFIGURED');

      const uploadPool = makeUploadPool(png);
      const uploadRes = await processNextUpload(uploadPool);
      assert.equal(uploadRes.status, 'PENDING_SCAN');
      assert.equal(uploadRes.retryable, true);
      assert.equal(uploadRes.reason, 'SCANNER_NOT_CONFIGURED');
      assert.equal(uploadPool.queries.some((q) => q.sql.includes('UPDATE mf_uploads.media_object')), false);

      assert.equal(await scanForEicarOrMalware(png), 'UNAVAILABLE');
      const mediaPool = makeRichMediaPool(png);
      const mediaRes = await processNextRichMedia(mediaPool);
      assert.equal(mediaRes.processed, false);
      assert.equal(mediaRes.status, 'PENDING_SCAN');
      assert.equal(mediaRes.retryable, true);
      assert.equal(mediaRes.reason, 'SCANNER_UNAVAILABLE');
      assert.equal(mediaPool.queries.some((q) => q.sql.includes('release_rich_media_claim')), true);
      assert.equal(mediaPool.queries.some((q) => q.sql.includes('complete_rich_media')), false);
    }

    // Also verify MANFUND_ENV=staging alone triggers fail-closed behavior.
    delete process.env.MANFUND_MODE;
    process.env.MANFUND_ENV = 'staging';
    assert.equal(await scanForEicarOrMalware(png), 'UNAVAILABLE');
  });
});

test('J23 ordinary uploads and rich media use isolated TCP clamd across clean, infected, unavailable, delayed, and malformed replies', async (t) => {
  const png = await makePngBuffer();
  const deadPort = await getDeadPort();
  let mode = 'CLEAN';
  const mock = await startMockClamd(t, (socket) => {
    if (mode === 'CLEAN') {
      socket.end('stream: OK\0');
    } else if (mode === 'INFECTED') {
      socket.end('stream: Synthetic-J23-Test FOUND\0');
    } else if (mode === 'DELAY') {
      // Hold connection open beyond timeout to simulate a stalled scanner.
      const timer = setTimeout(() => socket.end('stream: OK\0'), 5_000);
      timer.unref?.();
      socket.on('close', () => clearTimeout(timer));
    } else if (mode === 'TRICKLE') {
      // Send single bytes below idle timeout to verify hard overall deadline.
      const iv = setInterval(() => {
        if (!socket.destroyed) socket.write('\0');
      }, 60);
      iv.unref?.();
      socket.on('close', () => clearInterval(iv));
    } else if (mode === 'MALFORMED') {
      socket.end('GARBAGE_UNEXPECTED_REPLY\0');
    }
  });

  await withSavedEnv(['MANFUND_MODE', 'CLAMD_URL', 'CLAMD_HOST', 'CLAMD_PORT', 'CLAMD_TIMEOUT_MS', 'PATH'], async () => {
    delete process.env.CLAMD_HOST;
    delete process.env.CLAMD_PORT;
    process.env.CLAMD_URL = `tcp://127.0.0.1:${mock.port}`;
    process.env.CLAMD_TIMEOUT_MS = '250';
    // Prove zero dependency on local Docker CLI.
    process.env.PATH = '';

    // 0. Staging profile rejects loopback CLAMD_URL and fails closed (J16 + J23 defense-in-depth).
    process.env.MANFUND_MODE = 'staging';
    const stagingLoopback = await processNextUpload(makeUploadPool(png));
    assert.equal(stagingLoopback.status, 'PENDING_SCAN');
    assert.equal(stagingLoopback.retryable, true);
    assert.equal(stagingLoopback.reason, 'LOOPBACK_SERVICE_URL_FORBIDDEN:clamd');

    // Run loopback TCP mock tests under test-disposable mode (still zero Docker CLI).
    process.env.MANFUND_MODE = 'test-disposable';

    // 1. Approved synthetic CLEAN via CLAMD_URL on ordinary upload
    mode = 'CLEAN';
    const cleanUploadPool = makeUploadPool(png);
    const cleanUpload = await processNextUpload(cleanUploadPool);
    assert.equal(cleanUpload.status, 'CLEARED');
    assert.ok(mock.stats.scans >= 1);
    assert.equal(
      cleanUploadPool.queries.find((q) => q.sql.includes('UPDATE mf_profile.portfolio_item')).params[1],
      'CLEAN',
    );

    // 2. Approved synthetic CLEAN via CLAMD_URL on rich media
    const cleanMediaPool = makeRichMediaPool(png);
    const cleanMedia = await processNextRichMedia(cleanMediaPool);
    assert.equal(cleanMedia.processed, true);
    assert.equal(cleanMedia.status, 'CLEARED');

    // 3. Synthetic INFECTED on both paths
    mode = 'INFECTED';
    const infUploadPool = makeUploadPool(png);
    const infUpload = await processNextUpload(infUploadPool);
    assert.equal(infUpload.status, 'QUARANTINED_MALWARE');
    assert.equal(
      infUploadPool.queries.find((q) => q.sql.includes('UPDATE mf_uploads.media_object')).params[2],
      null,
    );
    assert.equal(
      infUploadPool.queries.find((q) => q.sql.includes('UPDATE mf_profile.portfolio_item')).params[1],
      'FLAGGED',
    );

    const infMediaPool = makeRichMediaPool(png);
    const infMedia = await processNextRichMedia(infMediaPool);
    assert.equal(infMedia.processed, true);
    assert.equal(infMedia.status, 'QUARANTINED_MALWARE');
    assert.equal(infMedia.processingStatus, 'BLOCKED_MALWARE');

    // 4. Delayed (hang) scanner -> fails closed, stays quarantined & retryable
    mode = 'DELAY';
    const delayUploadPool = makeUploadPool(png);
    const delayUpload = await processNextUpload(delayUploadPool);
    assert.equal(delayUpload.status, 'PENDING_SCAN');
    assert.equal(delayUpload.retryable, true);
    assert.equal(delayUpload.reason, 'TIMEOUT');
    assert.equal(delayUploadPool.queries.some((q) => q.sql.includes('UPDATE mf_uploads.media_object')), false);

    const delayMediaPool = makeRichMediaPool(png);
    const delayMedia = await processNextRichMedia(delayMediaPool, { clamdTimeoutMs: 250 });
    assert.equal(delayMedia.processed, false);
    assert.equal(delayMedia.status, 'PENDING_SCAN');
    assert.equal(delayMedia.retryable, true);
    assert.equal(delayMedia.reason, 'SCANNER_UNAVAILABLE');
    assert.equal(delayMediaPool.queries.some((q) => q.sql.includes('release_rich_media_claim')), true);

    // 5. Slow-trickle reply -> hard overall deadline triggers TIMEOUT
    mode = 'TRICKLE';
    const trickle = await scanBufferWithClamd(png, { host: '127.0.0.1', port: mock.port, timeoutMs: 200 });
    assert.equal(trickle.verdict, 'PENDING_SCAN');
    assert.equal(trickle.reason, 'TIMEOUT');

    // 6. Malformed reply -> fails closed & retryable
    mode = 'MALFORMED';
    const badUpload = await processNextUpload(makeUploadPool(png));
    assert.equal(badUpload.status, 'PENDING_SCAN');
    assert.equal(badUpload.retryable, true);
    assert.equal(badUpload.reason, 'UNEXPECTED_REPLY');

    // 7. Unreachable scanner -> fails closed & retryable via createClamdScanner too
    const scanner = createClamdScanner({
      host: '127.0.0.1',
      port: deadPort,
      timeoutMs: 200,
      retry: false,
      circuitBreaker: false,
    });
    const unreachUpload = await processNextUpload(makeUploadPool(png), scanner.scan);
    assert.equal(unreachUpload.status, 'PENDING_SCAN');
    assert.equal(unreachUpload.retryable, true);
    assert.equal(unreachUpload.reason, 'UNREACHABLE');

    process.env.CLAMD_URL = `tcp://127.0.0.1:${deadPort}`;
    const unreachMediaPool = makeRichMediaPool(png);
    const unreachMedia = await processNextRichMedia(unreachMediaPool);
    assert.equal(unreachMedia.processed, false);
    assert.equal(unreachMedia.status, 'PENDING_SCAN');
    assert.equal(unreachMedia.retryable, true);
    assert.equal(unreachMediaPool.queries.some((q) => q.sql.includes('complete_rich_media')), false);
  });
});

test('J23 moderation classification never replaces malware screening', async (t) => {
  const png = await makePngBuffer();
  const mock = await startMockClamd(t, (socket) => {
    socket.end('stream: Synthetic-Malware-With-Clean-Moderation FOUND\0');
  });

  // Even if caller attaches moderation/approval fields, malware screening still runs and blocks.
  const blocked = await processMediaBuffer({
    bytes: png,
    mimeType: 'image/png',
    mediaKind: 'image',
    filename: 'approved-by-moderation.png',
    clamdHost: '127.0.0.1',
    clamdPort: mock.port,
    moderationStatus: 'APPROVED',
    nsfwStatus: 'CLEAR',
    scanStatus: 'CLEAN',
    rightsDeclared: true,
  });
  assert.equal(blocked.scanStatus, 'QUARANTINED_MALWARE');
  assert.equal(blocked.processingStatus, 'BLOCKED_MALWARE');
  assert.equal(blocked.derivativeBytes, null);

  // And when clamd is unavailable, moderation approval still cannot clear the upload.
  const deadPort = await getDeadPort();
  await assert.rejects(
    () => processMediaBuffer({
      bytes: png,
      mimeType: 'image/png',
      mediaKind: 'image',
      filename: 'approved-by-moderation.png',
      clamdHost: '127.0.0.1',
      clamdPort: deadPort,
      moderationStatus: 'APPROVED',
      nsfwStatus: 'CLEAR',
      scanStatus: 'CLEAN',
      rightsDeclared: true,
    }),
    (err) => err.code === 'SCANNER_UNAVAILABLE',
  );
});

test('J23 live isolated clamd container check (if manfund-clamav is reachable on 127.0.0.1:3310)', async (t) => {
  const png = await makePngBuffer();
  const clean = await scanBufferWithClamd(png, { host: '127.0.0.1', port: 3310, timeoutMs: 5_000 });
  if (clean.reason === 'UNREACHABLE') {
    t.skip('No local clamd container listening on 127.0.0.1:3310');
    return;
  }
  assert.equal(clean.verdict, 'CLEAN');

  const infected = await scanBufferWithClamd(eicarBytes(), { host: '127.0.0.1', port: 3310, timeoutMs: 5_000 });
  assert.equal(infected.verdict, 'INFECTED');
  assert.match(infected.signature || '', /Eicar/i);
});

test('J23 review regressions: breaker retry budget, stale Tx2 portfolio guard, and CLAMD_URL host precedence', async (t) => {
  // 1. Default createClamdScanner breaker timeout must cover retry attempts without premature CIRCUIT_TIMEOUT.
  const slowSrv = net.createServer((socket) => { socket.on('error', () => {}); });
  await new Promise((resolve) => slowSrv.listen(0, '127.0.0.1', resolve));
  t.after(() => slowSrv.close());
  const slowPort = slowSrv.address().port;

  let attempts = 0;
  const timedScanner = createClamdScanner({
    timeoutMs: 120,
    retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 20 },
    scanFn: async () => {
      attempts += 1;
      await new Promise((r) => setTimeout(r, 120));
      return { verdict: 'PENDING_SCAN', reason: 'TIMEOUT' };
    },
  });
  const timedRes = await timedScanner.scan(Buffer.from('payload'));
  assert.equal(attempts, 2);
  assert.equal(timedRes.verdict, 'PENDING_SCAN');
  assert.equal(timedRes.reason, 'TIMEOUT');
  assert.equal(timedScanner.breaker.getStats().timeouts, 0);

  // Also verify default timeoutMs=5000 budget is strictly greater than 2 * 5000 + 300ms retry delay.
  const defaultScanner = createClamdScanner({ host: '127.0.0.1', port: slowPort });
  const defaultRes = await defaultScanner.scan(Buffer.from('payload'));
  assert.equal(defaultRes.verdict, 'PENDING_SCAN');
  assert.equal(defaultRes.reason, 'TIMEOUT');
  assert.equal(defaultScanner.breaker.getStats().timeouts, 0);

  // 2. Concurrent worker Tx 2 rowCount === 0 must not overwrite mf_profile.portfolio_item.
  const bytes = await makePngBuffer();
  const calls = [];
  const stalePool = {
    async connect() {
      return {
        async query(sql, params = []) {
          calls.push({ sql, params });
          if (sql.includes('AS ok')) return { rows: [{ ok: true }], rowCount: 1 };
          if (sql.includes('SKIP LOCKED')) {
            return {
              rows: [{
                id: 'obj-stale',
                portfolio_id: 'pf-stale',
                private_bytes: bytes,
                original_sha256: sha256(bytes),
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('UPDATE mf_uploads.media_object')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };
  const staleRes = await processNextUpload(stalePool, async () => 'INFECTED');
  assert.equal(staleRes.status, 'SKIPPED');
  assert.equal(staleRes.reason, 'ALREADY_PROCESSED');
  assert.equal(calls.some((c) => c.sql.includes('UPDATE mf_profile.portfolio_item')), false);

  // 3. scanForEicarOrMalware honors CLAMD_URL host when only clamdPort is overridden,
  //    and fails closed in release mode when clamdHost/CLAMD_URL/CLAMD_HOST are absent.
  await withSavedEnv(['MANFUND_MODE', 'CLAMD_URL', 'CLAMD_HOST', 'CLAMD_PORT'], async () => {
    delete process.env.CLAMD_HOST;
    delete process.env.CLAMD_PORT;
    process.env.MANFUND_MODE = 'staging';
    process.env.CLAMD_URL = 'tcp://127.0.0.1:3310';
    // Loopback CLAMD_URL must fail closed even if caller passes clamdPort override.
    assert.equal(await scanForEicarOrMalware(bytes, { clamdPort: slowPort }), 'UNAVAILABLE');
    delete process.env.CLAMD_URL;
    assert.equal(await scanForEicarOrMalware(bytes, { clamdPort: slowPort }), 'UNAVAILABLE');
  });
});

test('R03: vault-complete-routes and postgres-prodops receipt uploads NEVER produce CLEAN when clamd is unconfigured or unreachable in release mode', async () => {
  const { handleVaultCompleteRoute } = await import('../engagements/vault-complete-routes.mjs');
  const { postgresProdops } = await import('../prodops/postgres-prodops.mjs');
  const png = await makePngBuffer();
  const deadPort = await getDeadPort();
  const projectId = '11111111-1111-4111-8111-111111111111';
  const claimId = '22222222-2222-4222-8222-222222222222';
  const actorId = '33333333-3333-4333-8333-333333333333';

  await withSavedEnv(['MANFUND_MODE', 'MANFUND_ENV', 'CLAMD_HOST', 'CLAMD_PORT', 'CLAMD_URL', 'MANFUND_CLAMD_HOST', 'MANFUND_CLAMD_PORT', 'MANFUND_VAULT_BLOB_KEY'], async () => {
    delete process.env.CLAMD_HOST;
    delete process.env.CLAMD_PORT;
    delete process.env.CLAMD_URL;
    delete process.env.MANFUND_CLAMD_HOST;
    delete process.env.MANFUND_CLAMD_PORT;
    process.env.MANFUND_MODE = 'pilot';
    delete process.env.MANFUND_ENV;
    process.env.MANFUND_VAULT_BLOB_KEY = 'a'.repeat(64);

    // 1. Unconfigured scanner in pilot mode -> prodops receipt returns 503 SCANNER_UNAVAILABLE (never stores CLEAN)
    let storedReceipt = false;
    const prodopsPool = {
      connect: async () => ({
        query: async (sql) => {
          if (sql.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
          if (sql.includes('FROM mf_prodops.expense_claim')) {
            return { rows: [{ id: claimId, project_id: projectId, claimant_id: actorId, status: 'SUBMITTED' }] };
          }
          if (sql.includes('FROM mf_opportunities.project')) return { rows: [{ owner_id: actorId }] };
          if (sql.includes('store_vault_encrypted_blob')) {
            storedReceipt = true;
            return { rows: [{ data: {} }] };
          }
          return { rows: [], rowCount: 1 };
        },
        release() {},
      }),
    };
    const [unconfSt, unconfBody] = await postgresProdops(prodopsPool, {
      route: 'expenses/receipt',
      method: 'POST',
      token: 'tok-r03',
      body: { claimId, contentType: 'image/png', contentBase64: png.toString('base64') },
    });
    assert.equal(unconfSt, 503);
    assert.equal(unconfBody.error, 'SCANNER_UNAVAILABLE');
    assert.equal(unconfBody.reason, 'SCANNER_NOT_CONFIGURED');
    assert.equal(storedReceipt, false);

    // 2. Unreachable CLAMD_HOST/CLAMD_PORT in pilot mode -> prodops receipt returns 503 SCANNER_UNAVAILABLE
    process.env.CLAMD_HOST = '127.0.0.1';
    process.env.CLAMD_PORT = String(deadPort);
    const [deadSt, deadBody] = await postgresProdops(prodopsPool, {
      route: 'expenses/receipt',
      method: 'POST',
      token: 'tok-r03',
      body: { claimId, contentType: 'image/png', contentBase64: png.toString('base64') },
    });
    assert.equal(deadSt, 503);
    assert.equal(deadBody.error, 'SCANNER_UNAVAILABLE');
    assert.equal(storedReceipt, false);

    // 3. Vault upload in pilot mode (unconfigured + unreachable clamd) -> QUARANTINED (never CLEAN / protected_encrypted)
    for (const setup of ['unconfigured', 'unreachable']) {
      if (setup === 'unconfigured') {
        delete process.env.CLAMD_HOST;
        delete process.env.CLAMD_PORT;
      } else {
        process.env.CLAMD_HOST = '127.0.0.1';
        process.env.CLAMD_PORT = String(deadPort);
      }
      let recordedBucket = null;
      let recordedScan = null;
      const vaultClient = {
        query: async (sql, args) => {
          if (sql.includes('check_upload_freeze')) return { rows: [{ data: { frozen: false } }] };
          if (sql.includes('store_vault_encrypted_blob')) {
            recordedBucket = args[4];
            recordedScan = args[15];
            return { rows: [{ data: { id: 'blob-1', scanStatus: recordedScan, bucketKind: recordedBucket } }] };
          }
          return { rows: [], rowCount: 1 };
        },
      };
      const [vSt] = await handleVaultCompleteRoute({
        client: vaultClient,
        route: 'vault/assets/upload',
        method: 'POST',
        body: { projectId, filename: 'scene.png', contentType: 'image/png', contentBase64: png.toString('base64') },
        params: new URLSearchParams(),
        bearerHash: Buffer.alloc(32),
        actorId,
        lockdownVerified: false,
        lockdownResult: null,
        rawUserAgent: 'test',
      });
      assert.equal(vSt, 202, `vault upload (${setup}) must return 202 quarantine status`);
      assert.equal(recordedScan, 'QUARANTINED', `vault upload (${setup}) must NEVER be CLEAN`);
      assert.equal(recordedBucket, 'quarantine', `vault upload (${setup}) must NOT land in protected_encrypted`);
    }
  });
});
