import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { localPostgres } from './local-postgres.mjs';
import {
  computeStableDeliveryRef,
  createLoopbackSmtpTransport,
  getEmailOutboxDetailedHealth,
  getEmailOutboxHealth,
  processNextEmailOutbox,
  reconcileUnknownEmailOutbox,
  replayPoisonEmailOutbox,
} from '../packages/hiring/email-outbox-worker.mjs';
import { getWorkerQueueMetrics } from '../packages/platform/worker-pg-queue.mjs';

test('J24 PG19: fencing, stale lease, failed COMMIT, UNKNOWN reconciliation, allowlist, preferences, tombstone, backoff, poison replay & SMTP wire headers', async (t) => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());

  const activeUserId = 'aaaa1111-1111-4111-8111-111111111111';
  const optedOutUserId = 'bbbb2222-2222-4222-8222-222222222222';
  const deletedUserId = 'cccc3333-3333-4333-8333-333333333333';

  const workerOpts = { ...db.workerPool.options, max: 4 };
  db.stop();
  const dataDir = db.sql('SHOW data_directory;').match(/data_directory = "([^"]+)"/)[1];
  appendFileSync(join(dataDir, 'pg_hba.conf'), 'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust\n');
  db.sql(`
    INSERT INTO mf_identity.account(id, email_normalized, lifecycle_status) VALUES
      ('${activeUserId}', 'active.j24@example.invalid', 'ACTIVE'),
      ('${optedOutUserId}', 'optout.j24@example.invalid', 'ACTIVE'),
      ('${deletedUserId}', 'deleted.j24@example.invalid', 'ACTIVE');

    -- User opted out of INQUIRY_MESSAGE emails
    INSERT INTO mf_hiring.notification_preference(account_id, event_type, in_app, email, mandatory)
    VALUES ('${optedOutUserId}', 'INQUIRY_MESSAGE', true, false, false);

    -- Privacy deletion tombstone for deletedUserId (even mandatory events must suppress!)
    INSERT INTO mf_governance.deletion_tombstone(subject_type, subject_id, reason)
    VALUES ('ACCOUNT', '${deletedUserId}', 'J24 privacy erasure');

    -- Non-email domain events & malformed recipientId MUST NOT be claimed or counted as email backlog
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status) VALUES
      ('domain:member-ready', 'MemberReady.v1', '{"engagementId":"e1"}'::jsonb, 'PENDING'),
      ('domain:offer-issued', 'OfferIssued.v1', '{"offerId":"o1"}'::jsonb, 'PENDING'),
      ('domain:no-recipient', 'VAULT_SECURITY', '{"subject":"internal scan"}'::jsonb, 'PENDING'),
      ('domain:bad-uuid', 'VAULT_SECURITY', '{"recipientId":"not-a-uuid","subject":"bad"}'::jsonb, 'PENDING');
  `);
  db.start();

  const workerPool = new pg.Pool(workerOpts);
  const adminPool = new pg.Pool({ host: '127.0.0.1', port: workerOpts.port, user: 'mf_bootstrap', database: 'manfund_synthetic', max: 2 });
  t.after(() => workerPool.end());
  t.after(() => adminPool.end());

  // 1. Intended-events filter ignores all non-email / recipient-less / bad-UUID rows
  const noopRes = await processNextEmailOutbox(workerPool, { sendMail: async () => { throw new Error('MUST_NOT_SEND'); } }, { retry: false });
  assert.equal(noopRes.processed, false);
  const emptyMetrics = await getWorkerQueueMetrics(workerPool);
  assert.equal(emptyMetrics.outboxPending, 0, 'Non-email & invalid-UUID rows must not inflate queue metrics');
  const emptyHealth = await getEmailOutboxHealth(workerPool);
  assert.equal(emptyHealth.pendingCount, 0, 'Non-email & invalid-UUID rows must not inflate email health');

  // 2. Opted-out preference & deletion tombstone suppress delivery cleanly
  await adminPool.query(`
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status) VALUES
      ('j24:optout', 'INQUIRY_MESSAGE', jsonb_build_object('recipientId', '${optedOutUserId}', 'subject', 'Msg', 'summary', 'Body'), 'PENDING'),
      ('j24:tombstone', 'VAULT_SECURITY', jsonb_build_object('recipientId', '${deletedUserId}', 'subject', 'Sec', 'summary', 'Body'), 'PENDING');
  `);

  const sup1 = await processNextEmailOutbox(workerPool, { sendMail: async () => { throw new Error('MUST_NOT_SEND'); } }, { retry: false });
  assert.equal(sup1.status, 'SUPPRESSED');
  assert.equal(sup1.reason, 'PREFERENCE_OPTED_OUT');

  const sup2 = await processNextEmailOutbox(workerPool, { sendMail: async () => { throw new Error('MUST_NOT_SEND'); } }, { retry: false });
  assert.equal(sup2.status, 'SUPPRESSED');
  assert.equal(sup2.reason, 'ACCOUNT_DELETED_TOMBSTONE');

  // 3. Offline sink + exponential backoff skips immediate retry until next_attempt_at elapses
  await adminPool.query(`
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status)
    VALUES ('j24:backoff', 'APPLICATION_STATUS', jsonb_build_object('recipientId', '${activeUserId}', 'subject', 'Status', 'summary', 'Body'), 'PENDING');
  `);

  const offlineRes = await processNextEmailOutbox(
    workerPool,
    { async sendMail() { throw Object.assign(new Error('SMTP_OFFLINE'), { code: 'ECONNECTION' }); } },
    { maxAttempts: 3, backoffBaseSeconds: 60, backoffMaxSeconds: 300, retry: false },
  );
  assert.equal(offlineRes.status, 'PENDING');
  assert.equal(offlineRes.retryAfterSeconds, 60);
  const immediateSkip = await processNextEmailOutbox(
    workerPool,
    { async sendMail() { throw new Error('MUST_NOT_HAMMER_OFFLINE_SINK'); } },
    { retry: false },
  );
  assert.equal(immediateSkip.processed, false, 'Event in backoff window must not be reclaimed immediately');

  // 4. Exhaust retries to POISON, verify DLQ hook, replay & recover
  const dlqEvents = [];
  for (let i = 0; i < 2; i += 1) {
    await adminPool.query("UPDATE mf_platform.outbox_event SET next_attempt_at = NULL WHERE event_id = 'j24:backoff'");
    const r = await processNextEmailOutbox(
      workerPool,
      { async sendMail() { throw Object.assign(new Error('SMTP_DOWN'), { code: 'ECONNECTION' }); } },
      { maxAttempts: 3, backoffBaseSeconds: 0, retry: false, onDlq: (e) => dlqEvents.push(e) },
    );
    if (i === 1) assert.equal(r.status, 'POISON');
  }
  assert.equal(dlqEvents.length, 1);
  assert.equal(dlqEvents[0].sourceId, 'j24:backoff');

  const replayOk = await replayPoisonEmailOutbox(workerPool, 'j24:backoff', { reason: 'sink restored' });
  assert.equal(replayOk.ok, true);
  assert.equal(replayOk.status, 'PENDING');
  assert.equal(replayOk.deliveryRef, computeStableDeliveryRef('j24:backoff'));

  // Deliver via real loopback SMTP socket and inspect wire headers!
  const wireMessages = [];
  const smtpSrv = createServer((sock) => {
    let buf = '';
    let inData = false;
    let msg = '';
    sock.write('220 localhost ESMTP j24\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (inData) {
        msg += chunk.toString('utf8');
        if (msg.includes('\r\n.\r\n')) {
          wireMessages.push(msg);
          inData = false;
          sock.write('250 2.0.0 OK queued\r\n');
        }
        return;
      }
      const line = buf;
      buf = '';
      if (/^(EHLO|HELO)/i.test(line)) sock.write('250 localhost\r\n');
      else if (/^(MAIL FROM|RCPT TO)/i.test(line)) sock.write('250 OK\r\n');
      else if (/^DATA/i.test(line)) { inData = true; msg = ''; sock.write('354 End data\r\n'); }
      else if (/^QUIT/i.test(line)) sock.end('221 Bye\r\n');
    });
  }).listen(0, '127.0.0.1');
  await once(smtpSrv, 'listening');
  t.after(() => smtpSrv.close());

  const smtpTransport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: smtpSrv.address().port });
  const recovered = await processNextEmailOutbox(workerPool, smtpTransport, { maxAttempts: 3, retry: false });
  smtpTransport.close();
  assert.equal(recovered.status, 'SENT');
  assert.equal(recovered.deliveryRef, computeStableDeliveryRef('j24:backoff'));
  assert.equal(wireMessages.length, 1);
  assert.match(wireMessages[0], new RegExp(`X-Manfund-Delivery-Ref: ${computeStableDeliveryRef('j24:backoff')}`));
  assert.match(wireMessages[0], new RegExp(`Idempotency-Key: ${computeStableDeliveryRef('j24:backoff')}`));
  assert.match(wireMessages[0], new RegExp(`Message-ID: <${computeStableDeliveryRef('j24:backoff')}@manfund.local>`));

  // Verify poison replay refuses already-delivered and tombstoned events
  await adminPool.query(`
    UPDATE mf_platform.outbox_event SET status = 'POISON' WHERE event_id = 'j24:backoff';
    UPDATE mf_platform.outbox_event SET status = 'POISON' WHERE event_id = 'j24:tombstone';
  `);
  const replayDup = await replayPoisonEmailOutbox(workerPool, 'j24:backoff', { reason: 'should dedupe' });
  assert.equal(replayDup.status, 'SENT');
  assert.equal(replayDup.deduplicated, true);
  const replayTmb = await replayPoisonEmailOutbox(workerPool, 'j24:tombstone', { reason: 'should suppress' });
  assert.equal(replayTmb.status, 'SUPPRESSED');
  assert.equal(replayTmb.reason, 'ACCOUNT_DELETED_TOMBSTONE');

  // 5. Expired lease + competing consumer + stale worker fencing (Worker A vs Worker B)
  await adminPool.query(`
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status)
    VALUES ('j24:fence', 'VAULT_SECURITY', jsonb_build_object('recipientId', '${activeUserId}', 'subject', 'Fence', 'summary', 'Body'), 'PENDING');
  `);

  let workerASendStarted;
  let releaseWorkerA;
  const aStarted = new Promise((resolve) => { workerASendStarted = resolve; });
  const aGate = new Promise((resolve) => { releaseWorkerA = resolve; });

  const workerAPromise = processNextEmailOutbox(
    workerPool,
    {
      async sendMail() {
        workerASendStarted();
        await aGate;
        return { messageId: '<worker-a@local>' };
      },
    },
    { workerId: 'worker-A', leaseSeconds: 1, retry: false },
  );

  await aStarted;
  // Expire Worker A's lease so Worker B legitimately reclaims with claim_generation=2
  await adminPool.query("UPDATE mf_platform.outbox_event SET lease_until = clock_timestamp() - interval '10 seconds' WHERE event_id = 'j24:fence'");

  const workerBRes = await processNextEmailOutbox(
    workerPool,
    { async sendMail() { return { messageId: '<worker-b@local>' }; } },
    { workerId: 'worker-B', leaseSeconds: 60, retry: false },
  );
  assert.equal(workerBRes.status, 'SENT');
  assert.equal(workerBRes.claimGeneration, '2');

  releaseWorkerA();
  const workerARes = await workerAPromise;
  assert.equal(workerARes.status, 'STALE_CLAIM');
  assert.equal(workerARes.fenced, true);

  const deliveryCount = (await adminPool.query("SELECT count(*)::int AS n, max(smtp_message_id) AS mid FROM mf_platform.event_delivery WHERE event_id = 'j24:fence'")).rows[0];
  assert.equal(deliveryCount.n, 1);
  assert.equal(deliveryCount.mid, '<worker-b@local>', 'Competing Worker B delivery record must survive stale Worker A');

  // 6. Failed COMMIT after SMTP acceptance -> UNKNOWN -> reconcileUnknownEmailOutbox (DELIVERED & NOT_FOUND)
  await adminPool.query(`
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status) VALUES
      ('j24:unknown-delivered', 'SECURITY_ALERT', jsonb_build_object('recipientId', '${activeUserId}', 'subject', 'U1', 'summary', 'Body'), 'PENDING'),
      ('j24:unknown-notfound', 'SECURITY_ALERT', jsonb_build_object('recipientId', '${activeUserId}', 'subject', 'U2', 'summary', 'Body'), 'PENDING');
  `);

  let wrapCommit = true;
  const faultyPool = {
    query: (...args) => workerPool.query(...args),
    async connect() {
      const real = await workerPool.connect();
      let sawCompletionUpdate = false;
      return {
        async query(sql, params) {
          const s = String(sql);
          if (wrapCommit && s.includes("SET status = 'SENT'")) {
            sawCompletionUpdate = true;
          }
          if (wrapCommit && sawCompletionUpdate && s === 'COMMIT') {
            wrapCommit = false;
            throw Object.assign(new Error('INJECTED_COMMIT_DROP'), { code: '08006' });
          }
          return await real.query(sql, params);
        },
        release(discard) {
          return real.release(discard);
        },
      };
    },
  };

  const u1Res = await processNextEmailOutbox(
    faultyPool,
    { async sendMail() { return { messageId: '<u1-accepted@local>' }; } },
    { retry: false },
  );
  assert.equal(u1Res.status, 'UNKNOWN');
  assert.equal(u1Res.uncertainOutcome, true);
  assert.equal(u1Res.smtpMessageId, '<u1-accepted@local>');

  wrapCommit = true;
  const u2Res = await processNextEmailOutbox(
    faultyPool,
    { async sendMail() { return { messageId: '<u2-maybe@local>' }; } },
    { retry: false },
  );
  assert.equal(u2Res.status, 'UNKNOWN');

  const detailBefore = await getEmailOutboxDetailedHealth(workerPool);
  assert.equal(detailBefore.unknownCount, 2);
  assert.equal(detailBefore.suppressedCount, 2);

  // Reconcile: u1 confirmed DELIVERED (no resend!), u2 confirmed NOT_FOUND (requeued safely!)
  const recSummary = await reconcileUnknownEmailOutbox(workerPool, {
    async reconcileFn({ eventId }) {
      if (eventId === 'j24:unknown-delivered') {
        return { delivered: true, messageId: '<u1-accepted@local>' };
      }
      return { status: 'NOT_FOUND' };
    },
  });
  assert.deepEqual(recSummary, { checked: 2, markedSent: 1, requeued: 1, suppressed: 0, stillUnknown: 0 });

  const u2Delivered = await processNextEmailOutbox(
    workerPool,
    { async sendMail() { return { messageId: '<u2-final@local>' }; } },
    { retry: false },
  );
  assert.equal(u2Delivered.eventId, 'j24:unknown-notfound');
  assert.equal(u2Delivered.status, 'SENT');

  // 7. Real loopback SMTP disconnect AFTER DATA 354 -> UNKNOWN (no blind duplicate resend in same claim)
  await adminPool.query(`
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status)
    VALUES ('j24:data-drop', 'SECURITY_ALERT', jsonb_build_object('recipientId', '${activeUserId}', 'subject', 'Drop', 'summary', 'Body'), 'PENDING');
  `);
  let dataDropReceived = 0;
  const dropSrv = createServer((sock) => {
    let inData = false;
    let msg = '';
    sock.write('220 localhost ESMTP drop\r\n');
    sock.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (inData) {
        msg += s;
        if (msg.includes('\r\n.\r\n')) {
          dataDropReceived += 1;
          inData = false;
          sock.destroy();
        }
        return;
      }
      if (/^(EHLO|HELO)/i.test(s)) sock.write('250 localhost\r\n');
      else if (/^(MAIL FROM|RCPT TO)/i.test(s)) sock.write('250 OK\r\n');
      else if (/^DATA/i.test(s)) { inData = true; msg = ''; sock.write('354 End data\r\n'); }
    });
  }).listen(0, '127.0.0.1');
  await once(dropSrv, 'listening');
  t.after(() => dropSrv.close());

  const dropTransport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: dropSrv.address().port });
  const dropRes = await processNextEmailOutbox(workerPool, dropTransport, { maxAttempts: 3 });
  dropTransport.close();
  assert.equal(dataDropReceived, 1, 'Must NOT retry blindly after DATA 354 disconnect');
  assert.equal(dropRes.status, 'UNKNOWN');
  assert.equal(dropRes.uncertainOutcome, true);
  const dropMetrics = await getWorkerQueueMetrics(workerPool);
  assert.equal(dropMetrics.outboxUnknown, 1);

  // Verify non-email domain events & bad-UUID row remained completely untouched as PENDING
  const untouched = (await adminPool.query(
    "SELECT count(*)::int AS n FROM mf_platform.outbox_event WHERE event_id LIKE 'domain:%' AND status = 'PENDING'",
  )).rows[0].n;
  assert.equal(untouched, 4, 'Non-email domain events & bad-UUID row must remain untouched');
});
