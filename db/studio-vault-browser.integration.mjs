import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

const sha = v => createHash('sha256').update(v).digest();

test('Studio Vault complete real Chromium Playwright E2E (/vault all 4 new tabs @ 1280x800 & 375x812)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }
  const prevAllow = process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW;
  process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW = '1';
  t.after(() => {
    if (prevAllow === undefined) delete process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW;
    else process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW = prevAllow;
  });

  const db = await localPostgres(t, { auth: true });
  let api = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => api.close());

  const ownerId = randomUUID();
  const sessId = randomUUID();
  const ownerToken = randomBytes(24).toString('base64url');
  const projectId = randomUUID();
  const vaultId = randomUUID();
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const sub = `sv-br-${randomUUID().slice(0, 8)}`;

  await api.close();
  db.stop();
  db.sql(`BEGIN;
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
      VALUES ('${ownerId}', 'sv.browser@example.invalid', now(), now(), true, 'ACTIVE');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
      VALUES ('${issuer}', '${sub}', '${ownerId}', 'manfund-web', now() + interval '1 day');
    INSERT INTO mf_identity.session(id, token_sha256, account_id, issuer, subject, audience, epoch, expires_at)
      VALUES ('${sessId}', decode('${sha(ownerToken).toString('hex')}', 'hex'), '${ownerId}', '${issuer}', '${sub}', 'manfund-web', 1, now() + interval '1 day');
    INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical)
      VALUES ('${ownerId}', 'svbrowser');
    INSERT INTO mf_profile.person_profile(account_id, stage_name, bio)
      VALUES ('${ownerId}', 'SV Browser Owner', 'Synthetic Studio Vault browser test');
    INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessId}', '${ownerId}', '${issuer}', '${sub}', 'manfund-web', ARRAY['totp'], now(), now() + interval '15 minutes');
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${projectId}', '${ownerId}', 'Browser Vault Film', 'film', 'Hyderabad', 'en', true, true, 'APPROVED');
    INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
      VALUES ('${vaultId}', '${projectId}', '${ownerId}', 'READY', true, true);
  COMMIT;`);
  db.start();
  api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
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
    env: { ...process.env, API_PORT: String(apiPort), NODE_ENV: 'production', MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW: '1' },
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

  const browser = spawn(python, ['-B', resolve('tools/studio-vault-browser.py'), baseUrl], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000,
  });
  browser.stdin.end(JSON.stringify({ ownerToken, projectId }));
  let output = '';
  browser.stdout.on('data', chunk => { output += chunk; });
  browser.stderr.on('data', chunk => { output += chunk; });
  const [code] = await once(browser, 'exit');
  assert.equal(code, 0, `Studio Vault browser E2E failed:\n${output}`);
  assert.match(output, /Studio Vault browser E2E PASS 1280x800/);
  assert.match(output, /Studio Vault browser E2E PASS 375x812/);
});
