import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { postgresEngagements } from '../packages/engagements/postgres-engagements.mjs';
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

function makeAccount({ handle, stageName, email, withProfile = true }) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    handle,
    stageName,
    email,
    withProfile,
  };
}

function seedAccountSql(u) {
  const sub = `m10-br-${u.handle}`;
  const profileSql = u.withProfile
    ? `
    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic M10 browser account ${u.stageName}');`
    : '';

  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', now() - interval '30 days');

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');
    ${profileSql}
  `;
}

test('Milestone M10 Playwright E2E (comprehensive 1280x800 & 375x812 sweep, strict nonce CSP, axe-core WCAG 2.2 AA, 4-locale i18n, multi-account TanStack Query + BroadcastChannel, live WS/SSE)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });

  const userA = makeAccount({ handle: 'm10usera', stageName: 'M10 Creator A', email: 'm10-br-a@example.invalid' });
  const userB = makeAccount({ handle: 'm10userb', stageName: 'M10 Member B', email: 'm10-br-b@example.invalid' });
  const userAdmin = makeAccount({ handle: 'm10admin', stageName: 'M10 Operator', email: 'm10-br-admin@example.invalid' });
  const userOnb = makeAccount({ handle: 'm10onb', stageName: 'M10 Onboarding', email: 'm10-br-onb@example.invalid', withProfile: false });

  const engProjectId = randomUUID();
  const engOppId = randomUUID();
  const vaultId = randomUUID();
  const appId = randomUUID();

  db.stop();
  db.sql(`
    BEGIN;
    ${[userA, userB, userAdmin, userOnb].map(seedAccountSql).join('\n')}
    INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at)
    VALUES
      ('${userAdmin.accountId}', 'pilot', now() - interval '1 minute', now() + interval '4 hours'),
      ('${userAdmin.accountId}', 'governance', now() - interval '1 minute', now() + interval '4 hours'),
      ('${userAdmin.accountId}', 'opportunities', now() - interval '1 minute', now() + interval '4 hours'),
      ('${userAdmin.accountId}', 'taxonomy', now() - interval '1 minute', now() + interval '4 hours'),
      ('${userAdmin.accountId}', 'reels', now() - interval '1 minute', now() + interval '4 hours');
    INSERT INTO mf_identity.mfa_assertion (id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now(), now() + interval '5 minutes'
    FROM mf_identity.session WHERE account_id = '${userAdmin.accountId}';
    INSERT INTO mf_hiring.qualification (id, account_id, kind, title, status, valid_until)
    VALUES ('${randomUUID()}', '${userB.accountId}', 'IDENTITY', 'Gov Photo ID + Live Match', 'VERIFIED', now() + interval '30 days');
    INSERT INTO mf_opportunities.project (id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
    VALUES ('${engProjectId}', '${userA.accountId}', 'M10 Vault Feature', 'film', 'Hyderabad', 'te', true, true, 'APPROVED');
    INSERT INTO mf_opportunities.opportunity (id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, status)
    VALUES ('${engOppId}', '${engProjectId}', '${userA.accountId}', 'production_sound', 'sound', 'M10 Sound Mixer Call', 'te', 'Hyderabad', 'CONTRACT', 'PAID', 'INR', 4000, 6000, 'DAY', 'PUBLISHED');
    INSERT INTO mf_vault.studio_vault (id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
    VALUES ('${vaultId}', '${engProjectId}', '${userA.accountId}', 'READY', true, true);
    INSERT INTO mf_hiring.application (id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, human_actor_id)
    VALUES ('${appId}', '${engOppId}', '${engProjectId}', '${userA.accountId}', '${userB.accountId}', 'CLEARED_PORTFOLIO', 'SHORTLISTED', '${userA.accountId}');
    INSERT INTO mf_platform.short_link (slug, target_url, risk_level, created_by, target_type)
    VALUES ('m10safe', 'https://manfund.example/docs/m10-guide', 'SAFE', '${userA.accountId}', 'external');
    COMMIT;
  `);
  db.start();

  const futureLocal = '2028-01-15T18:00';
  const futureUtc = new Date(Date.now() + 14 * 86400_000).toISOString();
  const [draftSt, draftBody] = await postgresEngagements(db.authPool, {
    route: 'offers/draft',
    method: 'POST',
    token: userA.token,
    body: {
      applicationId: appId,
      engagementType: 'CONTRACT',
      payStatus: 'PAID',
      currency: 'INR',
      amount: 4500,
      payBasis: 'DAY',
      dutiesSummary: 'Production sound mixing and boom coordination.',
      termsText: 'Synthetic M10 browser contract terms v1.',
    },
  });
  assert.equal(draftSt, 201, `Seed offer draft failed: ${JSON.stringify(draftBody)}`);
  const offerId = draftBody.offer.id;

  const [issueSt, issueBody] = await postgresEngagements(db.authPool, {
    route: 'offers/issue',
    method: 'POST',
    token: userA.token,
    headers: { 'if-match': '"1"' },
    body: {
      offerId,
      localDeadline: futureLocal,
      deadlineTimezone: 'Asia/Kolkata',
      deadlineUtc: futureUtc,
    },
  });
  assert.equal(issueSt, 200, `Seed offer issue failed: ${JSON.stringify(issueBody)}`);

  const [acceptSt, acceptBody] = await postgresEngagements(db.authPool, {
    route: 'offers/accept',
    method: 'POST',
    token: userB.token,
    headers: { 'if-match': `"${issueBody.offer.version}"`, 'idempotency-key': 'm10-browser-accept-1' },
    body: { offerId, termsHash: issueBody.activeVersion.terms_hash },
  });
  assert.equal(acceptSt, 201, `Seed offer accept failed: ${JSON.stringify(acceptBody)}`);
  const engagementId = acceptBody.engagementId;

  for (const taskTitle of ['M10 Task One', 'M10 Task Two']) {
    const [tSt, tBody] = await postgresEngagements(db.authPool, {
      route: 'tasks',
      method: 'POST',
      token: userA.token,
      body: { projectId: engProjectId, department: 'Sound', title: taskTitle },
    });
    assert.equal(tSt, 201, `Seed task failed: ${JSON.stringify(tBody)}`);
  }

  const prevAllowedOrigins = process.env.REALTIME_ALLOWED_ORIGINS;
  const prevPublicWebOrigin = process.env.PUBLIC_WEB_ORIGIN;
  const prevLoopbackTargets = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
  process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';

  const api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
  let gateway = null;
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

    const browser = spawn(python, ['-B', resolve('tools/m10-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 360_000,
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
      tokenAdmin: userAdmin.token,
      accountIdAdmin: userAdmin.accountId,
      handleAdmin: userAdmin.handle,
      tokenOnb: userOnb.token,
      accountIdOnb: userOnb.accountId,
      safeSlug: 'm10safe',
      offerId,
      engagementId,
      vaultId,
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M10 browser E2E failed:\n${output}`);
    assert.match(output, /M10 browser E2E PASS CSP/);
    assert.match(output, /M10 browser E2E PASS INTERACTIVE/);
    assert.match(output, /M10 browser E2E PASS 1280x800/);
    assert.match(output, /M10 browser E2E PASS 375x812/);
  } finally {
    if (prevAllowedOrigins === undefined) delete process.env.REALTIME_ALLOWED_ORIGINS;
    else process.env.REALTIME_ALLOWED_ORIGINS = prevAllowedOrigins;
    if (prevPublicWebOrigin === undefined) delete process.env.PUBLIC_WEB_ORIGIN;
    else process.env.PUBLIC_WEB_ORIGIN = prevPublicWebOrigin;
    if (prevLoopbackTargets === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopbackTargets;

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
