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
import { verifyWebhookSignature } from '../packages/platform/moderation-filters.mjs';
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

function makeAccount({ handle, stageName, email, mfa = false, gov = false, newAccount = false }) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    handle,
    stageName,
    email,
    mfa,
    gov,
    newAccount,
  };
}

function seedAccountSql(u) {
  const sub = `m8-br-${u.handle}`;
  const createdExpr = u.newAccount ? 'now()' : "now() - interval '30 days'";
  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', ${createdExpr});

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic M8 browser account ${u.stageName}');

    ${u.mfa ? `
      INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${u.sessionId}', '${u.accountId}', '${ISSUER}', '${sub}', '${AUDIENCE}', ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}

    ${u.gov ? `
      INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at)
      VALUES ('${u.accountId}', 'governance', now() - interval '1 minute', now() + interval '2 hours');
    ` : ''}
  `;
}

test('Milestone M8 Playwright E2E (/moderation, /settings/notifications, /admin/moderation, /community live filters_changed, /safety, zero UUID inputs, axe-core, 1280x800 & 375x812)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });

  const userA = makeAccount({ handle: 'm8creatora', stageName: 'M8 Creator A', email: 'm8-br-a@example.invalid' });
  const userB = makeAccount({ handle: 'm8subjectb', stageName: 'M8 Subject B', email: 'm8-br-b@example.invalid', newAccount: true });
  const mod1 = makeAccount({ handle: 'm8govmod1', stageName: 'M8 Gov Mod 1', email: 'm8-br-mod1@example.invalid', mfa: true, gov: true });
  const mod2 = makeAccount({ handle: 'm8govmod2', stageName: 'M8 Gov Mod 2', email: 'm8-br-mod2@example.invalid', mfa: true, gov: true });

  db.stop();
  db.sql(`
    BEGIN;
    ${[userA, userB, mod1, mod2].map(seedAccountSql).join('\n')}
    COMMIT;
  `);
  db.start();

  // Mock loopback HTTP receiver for webhook & web push worker delivery checks
  const receivedWebhooks = [];
  const receivedPushes = [];
  const mockSink = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    if (req.url === '/webhook') {
      receivedWebhooks.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (req.url === '/push') {
      receivedPushes.push({ headers: req.headers, body });
      res.writeHead(201);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => mockSink.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => mockSink.close(r)));
  const mockPort = mockSink.address().port;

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

    const webhookSecret = 'whsec_m8_browser_e2e_secret_123456';
    const browser = spawn(python, ['-B', resolve('tools/m8-moderation-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 240_000,
    });
    browser.stdin.end(JSON.stringify({
      base: baseUrl,
      apiBase,
      rtHttp: `http://127.0.0.1:${rtPort}`,
      rtWs: `ws://127.0.0.1:${rtPort}`,
      tokenA: userA.token,
      accountIdA: userA.accountId,
      handleA: userA.handle,
      tokenB: userB.token,
      accountIdB: userB.accountId,
      handleB: userB.handle,
      tokenMod1: mod1.token,
      handleMod1: mod1.handle,
      tokenMod2: mod2.token,
      handleMod2: mod2.handle,
      mockWebhookUrl: `http://127.0.0.1:${mockPort}/webhook`,
      webhookSecret,
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M8 browser E2E failed:\n${output}`);
    assert.match(output, /M8 browser E2E PASS 1280x800/);
    assert.match(output, /M8 browser E2E PASS 375x812/);

    // Verify real loopback webhook delivery received with valid HMAC-SHA256 signature
    assert.ok(receivedWebhooks.length >= 1, 'Expected at least 1 signed webhook delivery to loopback sink');
    assert.equal(
      verifyWebhookSignature(
        webhookSecret,
        receivedWebhooks[0].headers['x-manfund-signature-256'],
        receivedWebhooks[0].body,
      ),
      true,
    );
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
