import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const shaHex = val => createHash('sha256').update(val).digest('hex');

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise(r => srv.close(r));
  return port;
}

function makeAccount({ handle, stageName, email }) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    handle,
    stageName,
    email,
  };
}

function seedAccountSql(u) {
  const sub = `m9-br-${u.handle}`;
  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', now() - interval '30 days');

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic M9 browser account ${u.stageName}');
  `;
}

/**
 * Generates a valid minimal 8kHz 8-bit mono PCM RIFF/WAV buffer (~0.5 seconds)
 * so Chromium <audio> loads metadata cleanly (readyState >= 1, error === null).
 */
function buildMinimalWavBuffer() {
  const sampleRate = 8000;
  const numSamples = 4000;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28); // byteRate
  buf.writeUInt16LE(1, 32); // blockAlign
  buf.writeUInt16LE(8, 34); // bitsPerSample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(numSamples, 40);
  buf.fill(0x80, 44);
  return buf;
}

test('Milestone M9 Playwright E2E (/spaces, /bots, /oauth/authorize, /podcasts, /events, /orgs, zero UUID inputs, axe-core, 1280x800 & 375x812)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });

  const userA = makeAccount({ handle: 'm9creatora', stageName: 'M9 Creator A', email: 'm9-br-a@example.invalid' });
  const userB = makeAccount({ handle: 'm9memberb', stageName: 'M9 Member B', email: 'm9-br-b@example.invalid' });

  db.stop();
  db.sql(`
    BEGIN;
    ${[userA, userB].map(seedAccountSql).join('\n')}
    COMMIT;
  `);
  db.start();

  const wavBytes = buildMinimalWavBuffer();
  const receivedSlashHooks = [];
  let mockPort = 0;

  const mockSink = createHttpServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/rss.xml' && (req.method === 'GET' || req.method === 'HEAD')) {
      const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>M9 Craft Audio</title>
    <description>Loopback E2E film craft podcast.</description>
    <language>en</language>
    <itunes:author>M9 Creator A</itunes:author>
    <item>
      <guid>m9-e2e-ep-1</guid>
      <title>Episode 1: M9 Loopback WAV</title>
      <description>Browser audio playback verification episode.</description>
      <enclosure url="http://127.0.0.1:${mockPort}/episode.wav" type="audio/wav" length="${wavBytes.length}" />
      <itunes:duration>00:01</itunes:duration>
      <itunes:episode>1</itunes:episode>
      <pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;
      res.writeHead(200, {
        'content-type': 'application/rss+xml; charset=utf-8',
        'content-length': Buffer.byteLength(rssXml, 'utf8'),
      });
      if (req.method === 'HEAD') res.end();
      else res.end(rssXml);
      return;
    }

    if (urlPath === '/episode.wav' && (req.method === 'GET' || req.method === 'HEAD')) {
      const total = wavBytes.length;
      const rangeHeader = String(req.headers.range || '');
      const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (rangeMatch) {
        const start = rangeMatch[1] ? Number.parseInt(rangeMatch[1], 10) : 0;
        const end = rangeMatch[2] ? Math.min(total - 1, Number.parseInt(rangeMatch[2], 10)) : total - 1;
        if (start >= total || end < start) {
          res.writeHead(416, { 'content-range': `bytes */${total}` });
          res.end();
          return;
        }
        const slice = wavBytes.subarray(start, end + 1);
        res.writeHead(206, {
          'content-type': 'audio/wav',
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${total}`,
          'content-length': slice.length,
        });
        if (req.method === 'HEAD') res.end();
        else res.end(slice);
        return;
      }
      res.writeHead(200, {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-length': total,
      });
      if (req.method === 'HEAD') res.end();
      else res.end(wavBytes);
      return;
    }

    if (urlPath === '/slash-hook' && req.method === 'POST') {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const body = Buffer.concat(chunks).toString('utf8');
      receivedSlashHooks.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ responseType: 'in_channel', text: 'Pong from loopback hook' }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise(r => mockSink.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => mockSink.close(r)));
  mockPort = mockSink.address().port;

  const prevAllowedOrigins = process.env.REALTIME_ALLOWED_ORIGINS;
  const prevPublicWebOrigin = process.env.PUBLIC_WEB_ORIGIN;
  const prevLoopbackTargets = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
  process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';

  const api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
  let gateway = null;
  let worker = null;
  let web = null;

  try {
    const apiBase = await api.getUrl();
    const apiPort = new URL(apiBase).port;
    const webPort = await freePort();
    const baseUrl = `http://127.0.0.1:${webPort}`;
    process.env.REALTIME_ALLOWED_ORIGINS = `${baseUrl},http://localhost:${webPort}`;
    process.env.PUBLIC_WEB_ORIGIN = baseUrl;

    gateway = await startRealtimeGateway({
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: [baseUrl, `http://localhost:${webPort}`],
      authPool: db.authPool,
      workerPool: db.workerPool,
      pgConfig: {
        host: db.workerPool.options.host,
        port: db.workerPool.options.port,
        database: fixtureDb,
        user: 'mf_processor',
        ssl: false,
      },
      authCheckIntervalMs: 5000,
    });
    const rtPort = gateway.port;

    const workerPgPort = db.workerPool.options.port;
    worker = spawn(process.execPath, [resolve('apps/worker/dist/main.js'), '--poll'], {
      cwd: resolve('.'),
      env: {
        ...process.env,
        WORKER_PG_PORT: String(workerPgPort),
        WORKER_POLL_MS: '400',
        MANFUND_TEST_LOOPBACK_TARGETS: '1',
      },
      stdio: 'pipe',
    });
    let workerStderr = '';
    worker.stderr.on('data', chunk => { workerStderr += chunk.toString(); });
    let workerReady = false;
    await new Promise((resolveReady, rejectReady) => {
      const timeout = setTimeout(() => rejectReady(new Error(`Worker startup timeout:\n${workerStderr}`)), 15_000);
      worker.stdout.on('data', chunk => {
        if (chunk.toString().includes('Worker polling quarantine queue')) {
          clearTimeout(timeout);
          workerReady = true;
          resolveReady();
        }
      });
      worker.once('exit', code => {
        if (!workerReady) {
          clearTimeout(timeout);
          rejectReady(new Error(`Worker exited prematurely (${code}):\n${workerStderr}`));
        }
      });
    });

    web = spawn(process.execPath, [
      resolve('apps/web/node_modules/next/dist/bin/next'),
      'start', '-H', '127.0.0.1', '-p', String(webPort),
    ], {
      cwd: resolve('apps/web'),
      env: {
        ...process.env,
        API_PORT: String(apiPort),
        REALTIME_PORT: String(rtPort),
        PUBLIC_WEB_ORIGIN: baseUrl,
        NODE_ENV: 'production',
      },
      stdio: 'pipe',
    });
    let webStderr = '';
    web.stderr.on('data', chunk => { webStderr += chunk.toString(); });

    let ready = false;
    for (let i = 0; i < 45; i += 1) {
      try {
        const r = await fetch(`${baseUrl}/login`);
        if (r.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise(r => setTimeout(r, 300));
    }
    assert.ok(ready, `Next.js server failed to start:\n${webStderr}`);

    const browser = spawn(python, ['-B', resolve('tools/m9-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 240_000,
    });
    browser.stdin.end(JSON.stringify({
      base: baseUrl,
      apiBase,
      rtHttp: `http://127.0.0.1:${rtPort}`,
      rtWs: `ws://127.0.0.1:${rtPort}`,
      mockBase: `http://127.0.0.1:${mockPort}`,
      tokenA: userA.token,
      accountIdA: userA.accountId,
      handleA: userA.handle,
      tokenB: userB.token,
      accountIdB: userB.accountId,
      handleB: userB.handle,
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M9 browser E2E failed:\n${output}`);
    assert.match(output, /M9 browser E2E PASS 1280x800/);
    assert.match(output, /M9 browser E2E PASS 375x812/);

    // Verify slash command webhook received valid HMAC signature header
    assert.ok(receivedSlashHooks.length >= 1, 'Expected at least 1 slash command webhook hit on loopback mock');
    assert.match(String(receivedSlashHooks[0].headers['x-manfund-signature-256'] || ''), /^t=\d+,v1=[0-9a-f]{64}$/);
  } finally {
    if (prevAllowedOrigins === undefined) delete process.env.REALTIME_ALLOWED_ORIGINS;
    else process.env.REALTIME_ALLOWED_ORIGINS = prevAllowedOrigins;
    if (prevPublicWebOrigin === undefined) delete process.env.PUBLIC_WEB_ORIGIN;
    else process.env.PUBLIC_WEB_ORIGIN = prevPublicWebOrigin;
    if (prevLoopbackTargets === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopbackTargets;

    for (const proc of [web, worker]) {
      if (proc) {
        if (proc.exitCode === null) {
          if (process.platform === 'win32' && proc.pid) {
            spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
          } else {
            proc.kill('SIGTERM');
          }
          if (proc.exitCode === null) await Promise.race([once(proc, 'exit'), new Promise(r => setTimeout(r, 3000))]);
        }
        proc.stdout?.destroy();
        proc.stderr?.destroy();
      }
    }
    if (gateway) await gateway.close();
    await api.close();
  }
});
