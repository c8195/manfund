import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('B07-B09 real Chromium Playwright E2E (/transparency receipt flow, /admin/governance, /admin/pilot, /engagements)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }
  const db = await localPostgres(t, { auth: true });
  let api = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => api.close());

  const actors = [];
  for (const name of ['operator', 'ordinary']) {
    const response = await fetch(await api.getUrl() + '/api/v1/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ issuer: 'https://idp.synthetic.invalid/realms/manfund', audience: 'manfund-web-synthetic', subject: 'console-' + name, email: name + '@example.invalid' }),
    });
    assert.equal(response.status, 201);
    actors.push(await response.json());
  }
  await api.close(); db.stop();
  db.sql(`UPDATE mf_identity.account SET email_verified_at=now(),phone_verified_at=now(),age_eligible=true;
    INSERT INTO mf_profile.handle_reservation(account_id,handle_canonical) VALUES ${actors.map((actor, index) => `('${actor.account.accountId}','console${index}')`).join(',')};
    INSERT INTO mf_profile.person_profile(account_id,stage_name,bio) VALUES ${actors.map((actor, index) => `('${actor.account.accountId}','Console ${index}','Synthetic browser test')`).join(',')};
    INSERT INTO mf_profile.admin_capability(account_id,capability,starts_at,expires_at)
    VALUES ('${actors[0].account.accountId}','pilot',now()-interval '1 minute',now()+interval '1 hour'),
      ('${actors[0].account.accountId}','governance',now()-interval '1 minute',now()+interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
    SELECT gen_random_uuid(),account_id,id,issuer,subject,audience,ARRAY['totp'],now(),now()+interval '5 minutes'
    FROM mf_identity.session WHERE account_id='${actors[0].account.accountId}';`);
  db.start(); api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
  const apiPort = new URL(await api.getUrl()).port;

  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const webPort = reserve.address().port;
  await new Promise(r => reserve.close(r));

  const web = spawn(process.execPath, [
    resolve('apps/web/node_modules/next/dist/bin/next'),
    'start', '-H', '127.0.0.1', '-p', String(webPort),
  ], {
    cwd: resolve('apps/web'),
    env: { ...process.env, API_PORT: String(apiPort), NODE_ENV: 'production' },
    stdio: 'pipe',
  });
  t.after(async () => {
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
  });

  // Wait for Next.js to accept connections
  const baseUrl = `http://127.0.0.1:${webPort}`;
  let ready = false;
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`${baseUrl}/transparency`);
      if (r.status === 200) { ready = true; break; }
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 300));
  }
  assert.ok(ready, 'Next.js server failed to start');

  // Keep this process's API event loop running while Chromium calls it.
  const browser = spawn(python, ['-B', resolve('tools/b07-b09-browser.py'), baseUrl], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000,
  });
  browser.stdin.end(JSON.stringify({ operatorToken: actors[0].session.token, ordinaryToken: actors[1].session.token }));
  let output = '';
  browser.stdout.on('data', chunk => { output += chunk; });
  browser.stderr.on('data', chunk => { output += chunk; });
  const [code] = await once(browser, 'exit');
  assert.equal(code, 0, `Browser E2E failed:\n${output}`);
  assert.match(output, /B07-B09 browser E2E PASS 1280x800/);
  assert.match(output, /B07-B09 browser E2E PASS 375x812/);
});
