import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { getEmailOutboxHealth, processNextEmailOutbox } from '../packages/hiring/email-outbox-worker.mjs';
import { createSchemaCompatibleReadiness } from '../packages/platform/runtime-config.mjs';
import { healthHandler } from '../tools/health.mjs';

const digest = (s) => createHash('sha256').update(s).digest();

test('Reassessment fixes #03, #05, #06, #10, #11 on live PostgreSQL 19 (migration 0066)', async (t) => {
  const db = await localPostgres(t, { auth: true });
  const authPool = db.authPool;
  const workerPool = db.workerPool;

  // Seed verified owner + approved project + MFA assertion + outbox row via offline single-user superuser SQL.
  const ownerId = randomUUID();
  const sessionId = randomUUID();
  const projectId = randomUUID();
  const otherProjId = randomUUID();
  const eventId = `reassess-evt-${randomUUID()}`;
  const sub = `reassess-${randomUUID().slice(0, 8)}`;
  const issuer = 'http://127.0.0.1:18080/realms/manfund';
  const bearer = randomBytes(24).toString('base64url');

  db.stop();
  db.sql(`BEGIN;
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
      VALUES ('${ownerId}', 'reassess.${ownerId.slice(0, 8)}@example.invalid', now(), now(), true, 'ACTIVE');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at)
      VALUES ('${issuer}', '${sub}', '${ownerId}', 'manfund-web', now() + interval '1 day');
    INSERT INTO mf_identity.session(id, token_sha256, account_id, issuer, subject, audience, epoch, expires_at)
      VALUES ('${sessionId}', decode('${digest(bearer).toString('hex')}', 'hex'), '${ownerId}', '${issuer}', '${sub}', 'manfund-web', 1, now() + interval '1 day');
    INSERT INTO mf_identity.mfa_assertion(id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${sessionId}', '${ownerId}', '${issuer}', '${sub}', 'manfund-web', ARRAY['totp'], now(), now() + interval '5 minutes');
    INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, publisher_verified, photo_id_live_match, evidence_status)
      VALUES ('${projectId}', '${ownerId}', 'Reassessment Vault Test', 'film', 'Hyderabad', 'te', true, true, 'APPROVED'),
             ('${otherProjId}', '${ownerId}', 'Other Project', 'film', 'Mumbai', 'hi', true, true, 'APPROVED');
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status, attempts)
      VALUES ('${eventId}', 'SECURITY_ALERT', '{"recipientId":"${ownerId}","subject":"Staging sink test","summary":"One-shot test"}'::jsonb, 'PENDING', 0);
  COMMIT;`);
  db.start();

  // Separate 4-connection mf_auth pool so concurrent duplicate replays hit PG19 truly in parallel.
  const concurrentAuthPool = new pg.Pool({ ...authPool.options, max: 4 });
  t.after(() => concurrentAuthPool.end().catch(() => {}));

  // Finding #11 & #10: Live API binds to API_PORT (winning over conflicting PORT)
  // and /api/v1/health/ready returns 200 on schema v66.
  const prevApiPort = process.env.API_PORT;
  const prevPort = process.env.PORT;
  // Dedicated pool for startApi() because api.close() ends the pool it owns.
  const apiAuthPool = new pg.Pool({ ...authPool.options, max: 2 });
  let api;
  try {
    process.env.API_PORT = '45912';
    process.env.PORT = '45913';
    api = await startApi({ authPool: apiAuthPool, pool: apiAuthPool });
    const url = await api.getUrl();
    assert.ok(url.endsWith(':45912'), `Expected API_PORT 45912 to win over PORT 45913, got ${url}`);
    const liveRes = await fetch(`${url}/api/v1/health/live`);
    assert.equal(liveRes.status, 200);
    const readyRes = await fetch(`${url}/api/v1/health/ready`);
    assert.equal(readyRes.status, 200);
  } finally {
    await api?.close?.();
    await apiAuthPool.end().catch(() => {});
    if (prevApiPort === undefined) delete process.env.API_PORT;
    else process.env.API_PORT = prevApiPort;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  // Unsupported bounds (min-1 = 65, max+1 = 67) return 503 via real healthHandler.
  async function invokeReady(handler) {
    let statusCode = 0;
    let body = '';
    const res = {
      setHeader() {},
      writeHead(code) { statusCode = code; },
      end(chunk) { body = String(chunk ?? ''); },
    };
    await handler({ method: 'GET', url: '/api/v1/health/ready' }, res);
    return { statusCode, body };
  }
  const tooLow = healthHandler(createSchemaCompatibleReadiness(authPool, { min: 67, expected: 67, max: 67 }));
  const tooHigh = healthHandler(createSchemaCompatibleReadiness(authPool, { min: 65, expected: 65, max: 65 }));
  assert.equal((await invokeReady(tooLow)).statusCode, 503);
  assert.equal((await invokeReady(tooHigh)).statusCode, 503);

  // Finding #06: Two distinct identical failures append 2 pairs AND advance studio_vault probe timestamps!
  const attempt1 = randomUUID();
  const attempt2 = randomUUID();
  const r1 = (await authPool.query(
    'SELECT mf_vault.create_vault($1, $2::uuid, false, true, $3::uuid, false) AS data',
    [digest(bearer), projectId, attempt1],
  )).rows[0].data;
  assert.equal(r1.status, 'PROVISIONING');
  assert.equal(r1.lastFailureReason, 'STORAGE_PROBE_FAILED');

  await new Promise(r => setTimeout(r, 40));

  const r2 = (await authPool.query(
    'SELECT mf_vault.create_vault($1, $2::uuid, false, true, $3::uuid, false) AS data',
    [digest(bearer), projectId, attempt2],
  )).rows[0].data;
  assert.equal(r2.status, 'PROVISIONING');
  assert.equal(r2.lastFailureReason, 'STORAGE_PROBE_FAILED');
  assert.ok(new Date(r2.lastStorageProbeAt).getTime() > new Date(r1.lastStorageProbeAt).getTime(), 'Second identical failure must advance probe timestamp');

  // Verify ledger via least-privilege owner RPC get_vault_provisioning_checks.
  const checksAfter2 = (await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(bearer), r1.id],
  )).rows[0].checks;
  assert.equal(checksAfter2.length, 4);
  const maxProbedAt = Math.max(...checksAfter2.map(c => new Date(c.probedAt).getTime()));
  assert.equal(new Date(r2.lastStorageProbeAt).getTime(), maxProbedAt);
  assert.ok(checksAfter2.some(c => c.attemptId === attempt1));
  assert.ok(checksAfter2.some(c => c.attemptId === attempt2));

  // Finding #05: Immediate replay + 4 concurrent duplicate replays of SAME attemptId produce strictly 1 pair!
  const attempt3 = randomUUID();
  const concurrentResults = await Promise.all([
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, false) AS data', [digest(bearer), projectId, attempt3]),
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, false) AS data', [digest(bearer), projectId, attempt3]),
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, false) AS data', [digest(bearer), projectId, attempt3]),
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, false) AS data', [digest(bearer), projectId, attempt3]),
  ]);
  assert.equal(concurrentResults.filter(x => x.rows[0].data.status === 'READY').length, 4);
  assert.equal(concurrentResults.filter(x => x.rows[0].data.replayed === true).length, 3);

  const checksAfter3 = (await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(bearer), r1.id],
  )).rows[0].checks;
  assert.equal(checksAfter3.filter(c => c.attemptId === attempt3).length, 2, 'One logical attempt_id must insert strictly 1 pair (2 rows) of checks');

  // >2s replay of attempt3 still inserts zero new rows.
  await new Promise(r => setTimeout(r, 2100));
  const replayAfter2s = (await authPool.query(
    'SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, true) AS data',
    [digest(bearer), projectId, attempt3],
  )).rows[0].data;
  assert.equal(replayAfter2s.replayed, true);
  const checksAfter2s = (await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(bearer), r1.id],
  )).rows[0].checks;
  assert.equal(checksAfter2s.filter(c => c.attemptId === attempt3).length, 2);

  // Deliberate recheck with NEW attemptId DOES insert a fresh pair!
  const attempt4 = randomUUID();
  const recheckRes = (await authPool.query(
    'SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, true) AS data',
    [digest(bearer), projectId, attempt4],
  )).rows[0].data;
  assert.equal(recheckRes.replayed, false);
  const checksAfter4 = (await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(bearer), r1.id],
  )).rows[0].checks;
  assert.equal(checksAfter4.length, 8);

  // Cross-project reuse of attemptId fails closed (sequential AND concurrent).
  await assert.rejects(
    authPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, false)', [digest(bearer), otherProjId, attempt3]),
    /ATTEMPT_ID_CONFLICT/,
  );

  const raceAttempt = randomUUID();
  const raceSettled = await Promise.allSettled([
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, true) AS data', [digest(bearer), projectId, raceAttempt]),
    concurrentAuthPool.query('SELECT mf_vault.create_vault($1, $2::uuid, true, true, $3::uuid, true) AS data', [digest(bearer), otherProjId, raceAttempt]),
  ]);
  assert.equal(raceSettled.filter(r => r.status === 'fulfilled').length, 1, 'Exactly one project may claim a fresh attempt_id');
  assert.equal(raceSettled.filter(r => r.status === 'rejected' && /ATTEMPT_ID_CONFLICT/.test(String(r.reason))).length, 1, 'Concurrent cross-project attempt_id reuse must throw ATTEMPT_ID_CONFLICT');

  // Finding #03: Verify outbox health age, transient outage retry, recovery, and deduplication.
  const hBefore = await getEmailOutboxHealth(workerPool);
  assert.ok(hBefore.pendingCount >= 1);
  assert.ok(hBefore.oldestPendingAgeSeconds >= 0);

  let sendCalls = 0;
  const failTransport = {
    sendMail: async () => {
      sendCalls += 1;
      const err = new Error('TEMP_DOWN');
      err.code = 'ECONNECTION';
      throw err;
    },
  };
  const failRes = await processNextEmailOutbox(workerPool, failTransport, { retry: false });
  assert.equal(failRes.status, 'PENDING');
  assert.equal(sendCalls, 1);

  const okTransport = {
    sendMail: async () => {
      sendCalls += 1;
      return { messageId: 'msg-1', accepted: ['x'] };
    },
  };
  const okRes = await processNextEmailOutbox(workerPool, okTransport, { retry: false });
  assert.equal(okRes.status, 'SENT');
  assert.equal(okRes.deduplicated, false);

  // Requeue same eventId offline & verify deduplication via mf_platform.event_delivery.
  await concurrentAuthPool.end();
  db.stop();
  db.sql(`UPDATE mf_platform.outbox_event SET status='PENDING', lease_until=NULL WHERE event_id='${eventId}';`);
  db.start();
  const postRestartWorkerPool = new pg.Pool({ ...workerPool.options, max: 2 });
  try {
    const callsBeforeDedup = sendCalls;
    const dedupRes = await processNextEmailOutbox(postRestartWorkerPool, okTransport, { retry: false });
    assert.equal(dedupRes.status, 'SENT');
    assert.equal(dedupRes.deduplicated, true);
    assert.equal(sendCalls, callsBeforeDedup, 'Deduplicated event must not re-send SMTP');
  } finally {
    await postRestartWorkerPool.end().catch(() => {});
  }
});
