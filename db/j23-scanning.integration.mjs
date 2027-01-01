import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { bootstrapStagingDatabase } from './staging/bootstrap.mjs';
import { createClamdScanner, scanBufferWithClamd } from '../packages/uploads/clamd-client.mjs';
import { processNextRichMedia } from '../packages/uploads/media-worker.mjs';
import { processNextUpload } from '../packages/uploads/postgres-worker.mjs';

const PG_BIN = process.env.PG_BIN || 'C:\\Program Files\\PostgreSQL\\19\\bin';
const PYTHON = process.env.STUDIO_PYTHON || 'python';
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

function makeDisposableCluster(t, label) {
  const root = mkdtempSync(join(tmpdir(), `mf-j23-${label}-`));
  const data = join(root, 'data');

  function run(program, args, input = '') {
    const opts = {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 50 * 1024 * 1024,
      ...(program === 'pg_ctl' ? { stdio: 'ignore' } : { input }),
      env: { ...process.env, LC_ALL: 'C', PGDATA: data },
    };
    let res = spawnSync(join(PG_BIN, program), args, opts);
    if (
      process.platform === 'win32' &&
      program === 'postgres' &&
      res.stderr?.includes('administrative permissions')
    ) {
      res = spawnSync(
        PYTHON,
        ['-B', join(process.cwd(), 'db/standalone-windows.py'), join(PG_BIN, 'postgres.exe'), ...args],
        opts,
      );
    }
    if (res.error) throw res.error;
    assert.equal(res.status, 0, `${program} failed: ${res.stderr}`);
    return res;
  }

  run('initdb', ['-D', data, '-U', 'mf_bootstrap', '--no-locale', '-E', 'UTF8', '--auth=reject', '--no-sync', '-c', 'listen_addresses=']);

  function singleSql(db, command) {
    const res = run(
      'postgres',
      ['--single', '-j', '-D', data, '-c', 'log_error_verbosity=verbose', db],
      command.trim().replace(/\r?\n\s*\r?\n/g, '\n') + '\n\n',
    );
    const errors = Array.from((res.stderr || '').matchAll(/(?:ERROR|FATAL|PANIC):\s+(\w+):\s*(.*)/g), (m) => `${m[1]}: ${m[2]}`);
    assert.deepEqual(errors, [], `Single-user SQL errors in ${db}: ${errors.join('; ')}`);
    return res.stdout;
  }

  let port = null;
  async function startTcp(hbaLines) {
    writeFileSync(join(data, 'pg_hba.conf'), hbaLines.join('\n') + '\n');
    const srv = net.createServer().listen(0, '127.0.0.1');
    await once(srv, 'listening');
    port = srv.address().port;
    await new Promise((resolve) => srv.close(resolve));
    run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
    return port;
  }

  function stopTcp() {
    if (existsSync(join(data, 'postmaster.pid'))) {
      run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
    }
  }

  t.after(() => {
    stopTcp();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  return {
    singleSql,
    startTcp,
    makePool: (database, user) => new pg.Pool({ host: '127.0.0.1', port, database, user, ssl: false, max: 4 }),
  };
}

function advanceOrdinaryOids(cluster, db) {
  cluster.singleSql(
    db,
    `DO $bootstrap$
     BEGIN
       FOR attempt IN 1..16384 LOOP
         CREATE TEMP SEQUENCE oid_probe;
         IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
         DROP SEQUENCE pg_temp.oid_probe;
       END LOOP;
       RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
     END $bootstrap$;`,
  );
}

async function getFreePort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function startMockClamd(t, handler) {
  const server = net.createServer((socket) => {
    const chunks = [];
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length >= 14 && buf.subarray(0, 10).toString('ascii') === 'zINSTREAM\0') {
        if (buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
          handler(socket, buf);
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return server.address().port;
}

test('J23 disposable PG19 manfund_staging: ordinary uploads and rich media stay quarantined on unavailable/delayed, reject infected, clear clean', async (t) => {
  const cluster = makeDisposableCluster(t, 'scan');
  cluster.singleSql('postgres', 'CREATE DATABASE manfund_staging;');
  advanceOrdinaryOids(cluster, 'manfund_staging');

  await cluster.startTcp([
    'local all all trust',
    'host manfund_staging mf_bootstrap 127.0.0.1/32 trust',
    'host manfund_staging mf_processor 127.0.0.1/32 trust',
  ]);

  const adminPool = cluster.makePool('manfund_staging', 'mf_bootstrap');
  t.after(() => adminPool.end());

  const bootstrapClient = await adminPool.connect();
  try {
    await bootstrapStagingDatabase({ client: bootstrapClient, environment: 'staging' });
  } finally {
    bootstrapClient.release();
  }

  const procPool = cluster.makePool('manfund_staging', 'mf_processor');
  t.after(() => procPool.end());

  const prevMode = process.env.MANFUND_MODE;
  const prevUrl = process.env.CLAMD_URL;
  process.env.MANFUND_MODE = 'staging';
  delete process.env.CLAMD_URL;
  t.after(() => {
    if (prevMode === undefined) delete process.env.MANFUND_MODE;
    else process.env.MANFUND_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.CLAMD_URL;
    else process.env.CLAMD_URL = prevUrl;
  });

  const accountId = randomUUID();
  const portfolioId = randomUUID();
  const ordinaryObjId = randomUUID();
  const richSessionId = randomUUID();
  const richObjId = randomUUID();
  const pngBytes = await sharp({
    create: { width: 12, height: 12, channels: 3, background: { r: 40, g: 160, b: 120 } },
  }).png().toBuffer();

  await adminPool.query(
    `INSERT INTO mf_identity.account (id, email_normalized, lifecycle_status)
     VALUES ($1, 'j23@staging.example.invalid', 'ACTIVE')`,
    [accountId],
  );
  await adminPool.query(
    `INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed)
     VALUES ($1, $2, 'J23 Ordinary Upload', true, 'PENDING', false)`,
    [portfolioId, accountId],
  );
  await adminPool.query(
    `INSERT INTO mf_uploads.media_object
       (id, owner_id, bucket, object_key, original_sha256, byte_size, portfolio_id, private_bytes, scan_status)
     VALUES ($1, $2, 'QUARANTINE', $3, $4, $5, $6, $7, 'PENDING_SCAN')`,
    [ordinaryObjId, accountId, `quarantine/${ordinaryObjId}.png`, sha256(pngBytes), pngBytes.length, portfolioId, pngBytes],
  );

  // 1. Unconfigured scanner in staging -> fails closed without spawning Docker CLI
  const uncfgRes = await processNextUpload(procPool);
  assert.equal(uncfgRes.status, 'PENDING_SCAN');
  assert.equal(uncfgRes.retryable, true);
  assert.equal(uncfgRes.reason, 'SCANNER_NOT_CONFIGURED');

  // 2. Unavailable scanner (dead port) -> stays PENDING_SCAN, portfolio stays PENDING / preview_allowed=false
  const deadPort = await getFreePort();
  const deadScanner = createClamdScanner({
    host: '127.0.0.1',
    port: deadPort,
    timeoutMs: 250,
    retry: false,
    circuitBreaker: false,
  });
  const unavailRes = await processNextUpload(procPool, deadScanner.scan);
  assert.equal(unavailRes.status, 'PENDING_SCAN');
  assert.equal(unavailRes.retryable, true);
  assert.equal(unavailRes.reason, 'UNREACHABLE');

  let rowCheck = (await adminPool.query('SELECT scan_status, derivative_bytes, metadata_stripped FROM mf_uploads.media_object WHERE id = $1', [ordinaryObjId])).rows[0];
  let pfCheck = (await adminPool.query('SELECT scan_status, preview_allowed FROM mf_profile.portfolio_item WHERE id = $1', [portfolioId])).rows[0];
  assert.equal(rowCheck.scan_status, 'PENDING_SCAN');
  assert.equal(rowCheck.derivative_bytes, null);
  assert.equal(pfCheck.scan_status, 'PENDING');
  assert.equal(pfCheck.preview_allowed, false);

  // 3. Delayed/timeout scanner -> stays PENDING_SCAN (retryable)
  let mockMode = 'DELAY';
  const mockPort = await startMockClamd(t, (socket) => {
    if (mockMode === 'DELAY') {
      const timer = setTimeout(() => socket.end('stream: OK\0'), 5_000);
      timer.unref?.();
      socket.on('close', () => clearTimeout(timer));
    } else if (mockMode === 'CLEAN') {
      socket.end('stream: OK\0');
    } else if (mockMode === 'INFECTED') {
      socket.end('stream: Eicar-Test-Signature FOUND\0');
    }
  });
  const delayScanner = createClamdScanner({
    host: '127.0.0.1',
    port: mockPort,
    timeoutMs: 250,
    retry: false,
    circuitBreaker: false,
  });
  const delayRes = await processNextUpload(procPool, delayScanner.scan);
  assert.equal(delayRes.status, 'PENDING_SCAN');
  assert.equal(delayRes.retryable, true);
  assert.equal(delayRes.reason, 'TIMEOUT');
  rowCheck = (await adminPool.query('SELECT scan_status, derivative_bytes FROM mf_uploads.media_object WHERE id = $1', [ordinaryObjId])).rows[0];
  assert.equal(rowCheck.scan_status, 'PENDING_SCAN');
  assert.equal(rowCheck.derivative_bytes, null);

  // 4. Approved synthetic CLEAN verdict -> clears ordinary upload and enables preview
  mockMode = 'CLEAN';
  const cleanScanner = createClamdScanner({
    host: '127.0.0.1',
    port: mockPort,
    timeoutMs: 2_000,
    retry: false,
    circuitBreaker: false,
  });
  const cleanRes = await processNextUpload(procPool, cleanScanner.scan);
  assert.equal(cleanRes.status, 'CLEARED');
  rowCheck = (await adminPool.query('SELECT scan_status, derivative_bytes, metadata_stripped FROM mf_uploads.media_object WHERE id = $1', [ordinaryObjId])).rows[0];
  pfCheck = (await adminPool.query('SELECT scan_status, preview_allowed FROM mf_profile.portfolio_item WHERE id = $1', [portfolioId])).rows[0];
  assert.equal(rowCheck.scan_status, 'CLEARED');
  assert.ok(rowCheck.derivative_bytes?.length > 0);
  assert.equal(rowCheck.metadata_stripped, true);
  assert.equal(pfCheck.scan_status, 'CLEAN');
  assert.equal(pfCheck.preview_allowed, true);

  // 5. Infected ordinary upload -> QUARANTINED_MALWARE / FLAGGED / preview_allowed=false
  const infectedPfId = randomUUID();
  const infectedObjId = randomUUID();
  await adminPool.query(
    `INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed)
     VALUES ($1, $2, 'J23 Infected Upload', true, 'PENDING', false)`,
    [infectedPfId, accountId],
  );
  await adminPool.query(
    `INSERT INTO mf_uploads.media_object
       (id, owner_id, bucket, object_key, original_sha256, byte_size, portfolio_id, private_bytes, scan_status)
     VALUES ($1, $2, 'QUARANTINE', $3, $4, $5, $6, $7, 'PENDING_SCAN')`,
    [infectedObjId, accountId, `quarantine/${infectedObjId}.png`, sha256(pngBytes), pngBytes.length, infectedPfId, pngBytes],
  );
  mockMode = 'INFECTED';
  const infRes = await processNextUpload(procPool, cleanScanner.scan);
  assert.equal(infRes.status, 'QUARANTINED_MALWARE');
  rowCheck = (await adminPool.query('SELECT scan_status, derivative_bytes FROM mf_uploads.media_object WHERE id = $1', [infectedObjId])).rows[0];
  pfCheck = (await adminPool.query('SELECT scan_status, preview_allowed FROM mf_profile.portfolio_item WHERE id = $1', [infectedPfId])).rows[0];
  assert.equal(rowCheck.scan_status, 'QUARANTINED_MALWARE');
  assert.equal(rowCheck.derivative_bytes, null);
  assert.equal(pfCheck.scan_status, 'FLAGGED');
  assert.equal(pfCheck.preview_allowed, false);

  // 6. Rich media path: unavailable -> stays PENDING_SCAN/QUEUED (claim released), then clean -> CLEARED/COMPLETE
  await adminPool.query(
    `INSERT INTO mf_uploads.upload_session
       (id, owner_id, filename, mime_type, total_bytes, received_bytes, status, expires_at, media_kind, expected_sha256)
     VALUES ($1, $2, 'rich.png', 'image/png', $3, $3, 'COMPLETED', clock_timestamp() + interval '1 hour', 'image', $4)`,
    [richSessionId, accountId, pngBytes.length, sha256(pngBytes)],
  );
  await adminPool.query(
    `INSERT INTO mf_uploads.media_object
       (id, owner_id, bucket, object_key, original_sha256, byte_size, upload_session_id, media_kind, mime_type, quarantine_bytes, storage_backend, scan_status)
     VALUES ($1, $2, 'QUARANTINE', $3, $4, $5, $6, 'image', 'image/png', $7, 'pg', 'PENDING_SCAN')`,
    [richObjId, accountId, `m7/${accountId}/${richObjId}`, sha256(pngBytes), pngBytes.length, richSessionId, pngBytes],
  );
  await adminPool.query(
    `INSERT INTO mf_uploads.media_metadata
       (media_id, owner_id, media_kind, mime_type, filename, byte_size, scan_status, processing_status)
     VALUES ($1, $2, 'image', 'image/png', 'rich.png', $3, 'PENDING_SCAN', 'QUEUED')`,
    [richObjId, accountId, pngBytes.length],
  );

  const richUnavail = await processNextRichMedia(procPool, {
    scanner: deadScanner.scanVerdict,
    allowInProcess: false,
  });
  assert.equal(richUnavail.processed, false);
  assert.equal(richUnavail.status, 'PENDING_SCAN');
  assert.equal(richUnavail.retryable, true);
  let mmCheck = (await adminPool.query('SELECT scan_status, processing_status FROM mf_uploads.media_metadata WHERE media_id = $1', [richObjId])).rows[0];
  assert.equal(mmCheck.scan_status, 'PENDING_SCAN');
  assert.equal(mmCheck.processing_status, 'QUEUED');

  mockMode = 'CLEAN';
  const richClean = await processNextRichMedia(procPool, {
    scanner: cleanScanner.scanVerdict,
    allowInProcess: false,
  });
  assert.equal(richClean.processed, true);
  assert.equal(richClean.status, 'CLEARED');
  assert.equal(richClean.processingStatus, 'COMPLETE');
  mmCheck = (await adminPool.query('SELECT scan_status, processing_status FROM mf_uploads.media_metadata WHERE media_id = $1', [richObjId])).rows[0];
  assert.equal(mmCheck.scan_status, 'CLEARED');
  assert.equal(mmCheck.processing_status, 'COMPLETE');

  // 7. Live isolated clamav/clamav container on 127.0.0.1:3310 (if reachable): staging refuses loopback, local scanner detects EICAR
  const probe = await scanBufferWithClamd(pngBytes, { host: '127.0.0.1', port: 3310, timeoutMs: 5_000 });
  if (probe.reason !== 'UNREACHABLE') {
    assert.equal(probe.verdict, 'CLEAN');
    const livePfId = randomUUID();
    const liveObjId = randomUUID();
    const eicar = eicarBytes();
    await adminPool.query(
      `INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed)
       VALUES ($1, $2, 'J23 Live ClamAV EICAR', true, 'PENDING', false)`,
      [livePfId, accountId],
    );
    await adminPool.query(
      `INSERT INTO mf_uploads.media_object
         (id, owner_id, bucket, object_key, original_sha256, byte_size, portfolio_id, private_bytes, scan_status)
       VALUES ($1, $2, 'QUARANTINE', $3, $4, $5, $6, $7, 'PENDING_SCAN')`,
      [liveObjId, accountId, `quarantine/${liveObjId}.bin`, sha256(eicar), eicar.length, livePfId, eicar],
    );
    // Staging mode rejects loopback CLAMD_URL and fails closed.
    process.env.CLAMD_URL = 'tcp://127.0.0.1:3310';
    const loopbackBlocked = await processNextUpload(procPool);
    assert.equal(loopbackBlocked.status, 'PENDING_SCAN');
    assert.equal(loopbackBlocked.retryable, true);
    assert.equal(loopbackBlocked.reason, 'LOOPBACK_SERVICE_URL_FORBIDDEN:clamd');

    // Explicit isolated clamd scanner detects EICAR and quarantines in PG19.
    const liveScanner = createClamdScanner({ host: '127.0.0.1', port: 3310, timeoutMs: 5_000, retry: false, circuitBreaker: false });
    const liveInfRes = await processNextUpload(procPool, liveScanner.scan);
    assert.equal(liveInfRes.status, 'QUARANTINED_MALWARE');
    pfCheck = (await adminPool.query('SELECT scan_status, preview_allowed FROM mf_profile.portfolio_item WHERE id = $1', [livePfId])).rows[0];
    assert.equal(pfCheck.scan_status, 'FLAGGED');
    assert.equal(pfCheck.preview_allowed, false);
  }
});
