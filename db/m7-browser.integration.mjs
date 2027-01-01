import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise(r => srv.close(r));
  return port;
}

function buildFlatePdf({ streams, pageCount = 2 }) {
  const pageRefs = Array.from({ length: pageCount }, (_, i) => `${3 + i} 0 R`).join(' ');
  const parts = [
    Buffer.from('%PDF-1.4\n', 'latin1'),
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
    Buffer.from(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pageCount} >>\nendobj\n`, 'latin1'),
  ];
  const contentStartId = 3 + pageCount;
  for (let p = 0; p < pageCount; p += 1) {
    const hasStream = p < streams.length;
    const contentsEntry = hasStream ? ` /Contents ${contentStartId + p} 0 R` : '';
    parts.push(Buffer.from(`${3 + p} 0 obj\n<< /Type /Page /Parent 2 0 R${contentsEntry} >>\nendobj\n`, 'latin1'));
  }
  for (let s = 0; s < streams.length; s += 1) {
    const compressed = deflateSync(Buffer.from(streams[s], 'latin1'));
    parts.push(
      Buffer.from(`${contentStartId + s} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      compressed,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    );
  }
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

test('Milestone M7 two-browser Playwright E2E (/media chunked upload + Pause/Resume, focal picker, BlurHash, FlateDecode PDF, EICAR/HEIC/SHA-256 errors, /community & /articles/new)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });
  const api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
  let gateway = null;
  let worker = null;
  let web = null;
  const prevAllowedOrigins = process.env.REALTIME_ALLOWED_ORIGINS;
  const prevPublicWebOrigin = process.env.PUBLIC_WEB_ORIGIN;

  try {
    const setupAccount = async (subject, email, handle, stageName) => {
      const apiBase = await api.getUrl();
      const call = async (path, body, tok) => {
        const res = await fetch(`${apiBase}/api/v1/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        assert.ok(res.ok, `${path} failed (${res.status}): ${JSON.stringify(json)}`);
        return json;
      };

      const reg = await call('auth/register', {
        issuer: 'https://idp.synthetic.invalid/realms/manfund',
        audience: 'manfund-web-synthetic',
        subject,
        email,
      });
      const tok = reg.session.token;
      await call('auth/email/verify', { token: reg.challenge.token }, tok);
      const { code } = await call('auth/otp/issue', { phone: '+910000000077', purpose: 'REGISTRATION' }, tok);
      await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok);
      await call('auth/consent', {
        isAdultConfirmed: true,
        ageYears: 29,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      }, tok);
      await call('profile/handles/reserve', { handle }, tok);
      await call('profile/create', { stageName, bio: `Synthetic M7 browser account ${stageName}` }, tok);
      return { accountId: reg.account.accountId, token: tok, handle };
    };

    const userA = await setupAccount('m7-br-a', 'm7-br-a@example.invalid', 'm7creatora', 'M7 Creator A');
    const userB = await setupAccount('m7-br-b', 'm7-br-b@example.invalid', 'm7viewerb', 'M7 Viewer B');

    // Generate >12 KiB noisy PNG so 4 KiB chunk size produces >= 4 chunks for deterministic Pause/Resume
    const width = 160;
    const height = 100;
    const rawRgb = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        rawRgb[i] = (x * 7 + y * 3) % 256;
        rawRgb[i + 1] = (x * 3 + y * 11 + 80) % 256;
        rawRgb[i + 2] = (x * 13 + y * 5 + 40) % 256;
      }
    }
    const samplePng = await sharp(rawRgb, { raw: { width, height, channels: 3 } }).png().toBuffer();
    assert.ok(samplePng.length > 12_288, `Expected sample PNG > 12 KiB, got ${samplePng.length}`);

    const samplePdf = buildFlatePdf({
      pageCount: 2,
      streams: [
        'BT /F1 12 Tf 72 720 Td (M7 Call Sheet: Stage Two Lighting) Tj ET',
        'BT /F1 12 Tf 72 700 Td (Grip & Anamorphic Prime Inventory) Tj ET',
      ],
    });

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
        WORKER_POLL_MS: '500',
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

    const browser = spawn(python, ['-B', resolve('tools/m7-media-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 240_000,
    });
    browser.stdin.end(JSON.stringify({
      base: baseUrl,
      rtHttp: `http://127.0.0.1:${rtPort}`,
      rtWs: `ws://127.0.0.1:${rtPort}`,
      tokenA: userA.token,
      handleA: userA.handle,
      tokenB: userB.token,
      handleB: userB.handle,
      pngBase64: samplePng.toString('base64'),
      pdfBase64: samplePdf.toString('base64'),
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M7 browser E2E failed:\n${output}`);
    assert.match(output, /M7 browser E2E PASS 1280x800/);
    assert.match(output, /M7 browser E2E PASS 375x812/);
  } finally {
    if (prevAllowedOrigins === undefined) delete process.env.REALTIME_ALLOWED_ORIGINS;
    else process.env.REALTIME_ALLOWED_ORIGINS = prevAllowedOrigins;
    if (prevPublicWebOrigin === undefined) delete process.env.PUBLIC_WEB_ORIGIN;
    else process.env.PUBLIC_WEB_ORIGIN = prevPublicWebOrigin;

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
