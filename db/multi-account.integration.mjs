import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  srv.close();
  return port;
}

function runPython(script, inputJson) {
  return new Promise((resolve, reject) => {
    const py = process.env.STUDIO_PYTHON || 'python';
    const child = spawn(py, ['-B', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`Python exited ${code}\n${stdout}\n${stderr}`));
    });
    child.stdin.end(JSON.stringify(inputJson));
  });
}

test('AT-MULTI-ACCOUNT cross-account feed, formal B06 apply, URL step guards, and 3-context isolation', async t => {
  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const apiCall = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setupAccount = async (subject, email, handle, stageName) => {
    const reg = await apiCall('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject,
      email,
    }, null, 201);
    const tok = reg.session.token;
    await apiCall('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await apiCall('auth/otp/issue', { phone: '+910000000051', purpose: 'REGISTRATION' }, tok, 201);
    await apiCall('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await apiCall('auth/consent', {
      isAdultConfirmed: true,
      ageYears: 27,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    await apiCall('profile/handles/reserve', { handle }, tok, 201);
    await apiCall('profile/create', { stageName, bio: `Public bio for ${stageName}` }, tok, 201);
    return { id: reg.account.accountId, tok, handle, email };
  };

  const owner = await setupAccount('ma-owner', 'owner.ma@example.invalid', 'produceranika', 'Producer Anika');
  const candidate = await setupAccount('ma-cand', 'cand.ma@example.invalid', 'dparjun', 'DP Arjun');
  const stranger = await setupAccount('ma-stranger', 'stranger.ma@example.invalid', 'strangerx', 'Stranger X');
  const reviewer = await setupAccount('ma-rev', 'rev.ma@example.invalid', 'reviewmeera', 'Reviewer Meera');

  const proj = await apiCall('opportunities/projects', {
    title: 'Coastal Thriller',
    format: 'film',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
  }, owner.tok, 201);

  await app.close();
  db.stop();
  db.sql(`
    INSERT INTO mf_profile.badge(id,account_id,tier,issuer,scope,expires_at,disclosure,verification_source) VALUES(gen_random_uuid(),'${candidate.id}','PERSONAL_IDENTITY','synthetic-review','identity',now()+interval '1 hour','Synthetic test','synthetic-case');
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
    VALUES ('${reviewer.id}', 'opportunities', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
    FROM mf_identity.session WHERE account_id = '${reviewer.id}' AND revoked_at IS NULL LIMIT 1;
  `);
  db.start();
  app = await startApi({ port: 0, authPool: db.authPool });

  await apiCall('opportunities/admin/review', {
    action: 'APPROVE_PROJECT',
    projectId: proj.id,
    expectedVersion: proj.version,
    evidenceRef: 'syn-ev-ma',
  }, reviewer.tok, 200);

  const opp = await apiCall('opportunities/create', {
    projectId: proj.id,
    craftId: 'cinematographer',
    title: 'Night Shoot DP',
    duties: 'Shoot coastal night unit.',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 4000,
    amountMax: 6000,
    payBasis: 'DAY',
  }, owner.tok, 201);
  await apiCall('opportunities/transition', { opportunityId: opp.id, nextStatus: 'REVIEW', expectedVersion: 1 }, owner.tok, 200);
  await apiCall('opportunities/transition', { opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }, owner.tok, 200);

  // Spin up Next.js production server against this live API port
  await apiCall('opportunities/assessments/tasks', {
    opportunityId: opp.id, craftId: 'cinematographer', title: 'Lighting study', durationMinutes: 15,
  }, owner.tok, 201);
  const apiUrl = new URL(await app.getUrl());
  const webPort = await freePort();
  const webUrl = `http://127.0.0.1:${webPort}`;
  const web = spawn(process.execPath, ['./node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(webPort)], {
    cwd: new URL('../apps/web/', import.meta.url),
    env: { ...process.env, API_PORT: apiUrl.port, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let webErr = '';
  web.stderr.on('data', d => { webErr += d.toString(); });
  t.after(() => { web.kill(); });

  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 25000;
    const poll = async () => {
      try {
        const res = await fetch(webUrl + '/');
        if (res.status > 0) return resolve();
      } catch { /* retrying */ }
      if (Date.now() > deadline) return reject(new Error(`Next.js startup timeout: ${webErr}`));
      setTimeout(poll, 300);
    };
    void poll();
  });

  const out = await runPython('tools/multi-account-e2e.py', {
    base: webUrl,
    ownerToken: owner.tok,
    ownerHandle: owner.handle,
    candidateToken: candidate.tok,
    candidateEmail: candidate.email,
    strangerToken: stranger.tok,
    opportunityId: opp.id,
  });
  assert.match(out, /Multi-account 3-context E2E PASS/);
});
