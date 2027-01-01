import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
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

test('Milestone M4 two-browser Playwright E2E (/community, /post/[id], /bookmarks, 3-post thread, poll, threadgate 403, live quote detach)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });

  let api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
  let gateway = null;
  let web = null;
  const prevAllowedOrigins = process.env.REALTIME_ALLOWED_ORIGINS;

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
      const { code } = await call('auth/otp/issue', { phone: '+910000000071', purpose: 'REGISTRATION' }, tok);
      await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok);
      await call('auth/consent', {
        isAdultConfirmed: true,
        ageYears: 28,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      }, tok);
      await call('profile/handles/reserve', { handle }, tok);
      await call('profile/create', { stageName, bio: `Synthetic M4 browser account ${stageName}` }, tok);
      return { accountId: reg.account.accountId, token: tok, handle };
    };

    const userA = await setupAccount('m4-br-a', 'm4-br-a@example.invalid', 'm4usera', 'M4 User A');
    const userB = await setupAccount('m4-br-b', 'm4-br-b@example.invalid', 'm4userb', 'M4 User B');

    const apiPort = new URL(await api.getUrl()).port;
    const webPort = await freePort();
    const baseUrl = `http://127.0.0.1:${webPort}`;
    process.env.REALTIME_ALLOWED_ORIGINS = `${baseUrl},http://localhost:${webPort}`;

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

    web = spawn(process.execPath, [
      resolve('apps/web/node_modules/next/dist/bin/next'),
      'start', '-H', '127.0.0.1', '-p', String(webPort),
    ], {
      cwd: resolve('apps/web'),
      env: {
        ...process.env,
        API_PORT: String(apiPort),
        REALTIME_PORT: String(rtPort),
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

    const browser = spawn(python, ['-B', resolve('tools/m4-social-feed-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 180_000,
    });
    browser.stdin.end(JSON.stringify({
      base: baseUrl,
      rtHttp: `http://127.0.0.1:${rtPort}`,
      rtWs: `ws://127.0.0.1:${rtPort}`,
      tokenA: userA.token,
      handleA: userA.handle,
      tokenB: userB.token,
      handleB: userB.handle,
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M4 browser E2E failed:\n${output}`);
    assert.match(output, /M4 browser E2E PASS 1280x800/);
    assert.match(output, /M4 browser E2E PASS 375x812/);
  } finally {
    if (prevAllowedOrigins === undefined) delete process.env.REALTIME_ALLOWED_ORIGINS;
    else process.env.REALTIME_ALLOWED_ORIGINS = prevAllowedOrigins;
    if (web) {
      if (web.exitCode === null) {
        if (process.platform === 'win32' && web.pid) {
          spawnSync('taskkill', ['/T', '/F', '/PID', String(web.pid)], { stdio: 'ignore', windowsHide: true });
        } else {
          web.kill('SIGTERM');
        }
        if (web.exitCode === null) await Promise.race([once(web, 'exit'), new Promise(r => setTimeout(r, 3000))]);
      }
      web.stdout?.destroy();
      web.stderr?.destroy();
    }
    if (gateway) await gateway.close();
    await api.close();
  }
});
