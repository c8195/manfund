import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import {
  EMAIL_OUTBOX_EVENT_TYPES,
  computeStableDeliveryRef,
  createLoopbackSmtpTransport,
  getEmailOutboxHealth,
  processNextEmailOutbox,
} from './email-outbox-worker.mjs';

test('J24: failed COMMIT after SMTP acceptance discards aborted client, uses fresh client, fences by claim_generation, and records UNKNOWN', async () => {
  let clientSeq = 0;
  let commitCalls = 0;
  const released = [];
  const statusUpdates = [];
  const sentMessages = [];

  const mockPool = {
    async connect() {
      const clientId = ++clientSeq;
      let txAborted = false;
      return {
        async query(sql, params = []) {
          const s = String(sql);
          if (s.includes('UPDATE mf_platform.outbox_event e')) {
            return {
              rows: [{
                event_id: 'evt-commit-fail',
                event_type: 'SECURITY_ALERT',
                payload: { recipientId: '11111111-1111-4111-8111-111111111111', subject: 'S', summary: 'B' },
                attempts: 1,
                claim_generation: '7',
                delivery_ref: computeStableDeliveryRef('evt-commit-fail'),
              }],
            };
          }
          if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
          if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
          if (s === 'COMMIT') {
            commitCalls += 1;
            if (commitCalls === 2) {
              txAborted = true;
              throw Object.assign(new Error('COMMIT_LOST'), { code: '08006' });
            }
            return { rows: [], rowCount: 0 };
          }
          if (s.includes('UPDATE mf_platform.outbox_event') && s.includes('status = $3')) {
            statusUpdates.push({ clientId, txAborted, params, sql: s.replace(/\s+/g, ' ').trim() });
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 1 };
        },
        release(discard) {
          released.push({ clientId, discard: Boolean(discard) });
        },
      };
    },
  };

  const res = await processNextEmailOutbox(
    mockPool,
    {
      async sendMail(msg) {
        sentMessages.push(msg);
        return { messageId: '<accepted-1@sink.local>' };
      },
    },
    { retry: false },
  );

  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].headers['X-Manfund-Delivery-Ref'], computeStableDeliveryRef('evt-commit-fail'));
  assert.equal(sentMessages[0].headers['Idempotency-Key'], computeStableDeliveryRef('evt-commit-fail'));
  assert.equal(res.status, 'UNKNOWN');
  assert.equal(res.uncertainOutcome, true);
  assert.equal(res.smtpMessageId, '<accepted-1@sink.local>');

  // Client 2 (failed COMMIT) MUST be discarded; status update MUST run on fresh client 3!
  assert.deepEqual(released.find((r) => r.clientId === 2), { clientId: 2, discard: true });
  assert.equal(statusUpdates.length, 1);
  assert.equal(statusUpdates[0].clientId, 3);
  assert.equal(statusUpdates[0].txAborted, false);
  assert.equal(statusUpdates[0].params[1], '7', 'Status update must fence on claim_generation');
  assert.equal(statusUpdates[0].params[2], 'UNKNOWN', 'Accepted-then-failed-commit must enter UNKNOWN, not PENDING');
  assert.match(statusUpdates[0].sql, /claim_generation = \$2/);
});

test('J24: stale worker completion is fenced and does NOT insert event_delivery or overwrite competing claim', async () => {
  let eventDeliveryInserts = 0;
  let rollbacks = 0;
  const mockPool = {
    async connect() {
      return {
        async query(sql) {
          const s = String(sql);
          if (s.includes('UPDATE mf_platform.outbox_event e')) {
            return {
              rows: [{
                event_id: 'evt-stale',
                event_type: 'INQUIRY_MESSAGE',
                payload: { recipientId: '11111111-1111-4111-8111-111111111111', subject: 'S', summary: 'B' },
                attempts: 1,
                claim_generation: '3',
                delivery_ref: computeStableDeliveryRef('evt-stale'),
              }],
            };
          }
          if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
          if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
          if (s.includes('WHERE event_id = $1') && s.includes('claim_generation = $2')) {
            // Simulate competing consumer having bumped claim_generation to 4!
            return { rows: [], rowCount: 0 };
          }
          if (s.includes('INSERT INTO mf_platform.event_delivery')) {
            eventDeliveryInserts += 1;
            return { rows: [], rowCount: 1 };
          }
          if (s === 'ROLLBACK') {
            rollbacks += 1;
          }
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const res = await processNextEmailOutbox(
    mockPool,
    { async sendMail() { return { messageId: '<stale@local>' }; } },
    { retry: false },
  );
  assert.equal(res.status, 'STALE_CLAIM');
  assert.equal(res.fenced, true);
  assert.equal(eventDeliveryInserts, 0, 'Stale worker must never write event_delivery');
  assert.ok(rollbacks >= 1);
});

test('J24: retry/reclaim consults sink dedupe before re-sending', async () => {
  let sendCalls = 0;
  let lookupCalls = 0;
  const mockPool = {
    async connect() {
      return {
        async query(sql) {
          const s = String(sql);
          if (s.includes('UPDATE mf_platform.outbox_event e')) {
            return {
              rows: [{
                event_id: 'evt-dedupe',
                event_type: 'APPLICATION_STATUS',
                payload: { recipientId: '11111111-1111-4111-8111-111111111111', subject: 'S', summary: 'B' },
                attempts: 2,
                claim_generation: '2',
                delivery_ref: computeStableDeliveryRef('evt-dedupe'),
              }],
            };
          }
          if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
          if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const res = await processNextEmailOutbox(
    mockPool,
    {
      async sendMail() { sendCalls += 1; return { messageId: '<dup@local>' }; },
      async lookupDelivery({ deliveryRef }) {
        lookupCalls += 1;
        assert.equal(deliveryRef, computeStableDeliveryRef('evt-dedupe'));
        return { delivered: true, messageId: '<orig@local>' };
      },
    },
    { retry: false },
  );
  assert.equal(lookupCalls, 1);
  assert.equal(sendCalls, 0, 'Must not resend when sink confirms prior acceptance');
  assert.equal(res.status, 'SENT');
  assert.equal(res.reconciledFromSink, true);
  assert.equal(res.smtpMessageId, '<orig@local>');
});

test('J24: EMAIL_OUTBOX_EVENT_TYPES excludes non-email domain events', () => {
  for (const nonEmail of ['MemberReady.v1', 'OfferIssued.v1', 'OnboardingDeadlineReview.v1', 'VaultDailyDigest.v1', 'offer.issued']) {
    assert.equal(EMAIL_OUTBOX_EVENT_TYPES.includes(nonEmail), false, `Must exclude ${nonEmail}`);
  }
  for (const intended of ['APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING']) {
    assert.equal(EMAIL_OUTBOX_EVENT_TYPES.includes(intended), true, `Must include ${intended}`);
  }
});

test('J24: real loopback SMTP disconnect AFTER DATA 354 classifies UNKNOWN without blind duplicate retry', async (t) => {
  let serverReceivedMail = 0;
  let dataCommands = 0;
  const srv = createServer((sock) => {
    let inData = false;
    let msg = '';
    sock.write('220 localhost ESMTP\r\n');
    sock.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (inData) {
        msg += s;
        if (msg.includes('\r\n.\r\n')) {
          serverReceivedMail += 1;
          inData = false;
          sock.destroy();
        }
        return;
      }
      if (/^(EHLO|HELO)/i.test(s)) sock.write('250 localhost\r\n');
      else if (/^(MAIL FROM|RCPT TO)/i.test(s)) sock.write('250 OK\r\n');
      else if (/^DATA/i.test(s)) {
        inData = true;
        msg = '';
        dataCommands += 1;
        sock.write('354 End data\r\n');
      }
    });
  }).listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => srv.close());

  const statusWrites = [];
  const mockPool = {
    async connect() {
      return {
        async query(sql, params = []) {
          const s = String(sql);
          if (s.includes('UPDATE mf_platform.outbox_event e')) {
            return {
              rows: [{
                event_id: 'evt-drop-after-data',
                event_type: 'SECURITY_ALERT',
                payload: { recipientId: '11111111-1111-4111-8111-111111111111', subject: 'S', summary: 'B' },
                attempts: 1,
                claim_generation: '4',
                delivery_ref: computeStableDeliveryRef('evt-drop-after-data'),
              }],
            };
          }
          if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
          if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
          if (s.includes('status = $3')) statusWrites.push({ status: params[2], lastError: params[3], claimGen: params[1] });
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const transport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: srv.address().port });
  t.after(() => transport.close());
  // Default retry options (same as production worker): MUST NOT retry after 354 DATA drop!
  const res = await processNextEmailOutbox(mockPool, transport, { maxAttempts: 3 });

  assert.equal(serverReceivedMail, 1, 'Must NOT blindly resend inside the same claim after DATA 354 drop');
  assert.equal(dataCommands, 1);
  assert.equal(res.status, 'UNKNOWN');
  assert.equal(res.uncertainOutcome, true);
  assert.equal(statusWrites.length, 1);
  assert.equal(statusWrites[0].status, 'UNKNOWN');
  assert.equal(statusWrites[0].claimGen, '4');
  assert.match(statusWrites[0].lastError, /^SMTP_DATA_PHASE_UNKNOWN:/);
});

test('J24: real loopback SMTP disconnect BEFORE DATA (MAIL FROM) safely retries as PENDING', async (t) => {
  let mailFromAttempts = 0;
  const srv = createServer((sock) => {
    sock.write('220 localhost ESMTP\r\n');
    sock.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (/^(EHLO|HELO)/i.test(s)) sock.write('250 localhost\r\n');
      else if (/^MAIL FROM/i.test(s)) {
        mailFromAttempts += 1;
        sock.destroy();
      }
    });
  }).listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => srv.close());

  const mockPool = {
    async connect() {
      return {
        async query(sql) {
          const s = String(sql);
          if (s.includes('UPDATE mf_platform.outbox_event e')) {
            return {
              rows: [{
                event_id: 'evt-drop-before-data',
                event_type: 'SECURITY_ALERT',
                payload: { recipientId: '11111111-1111-4111-8111-111111111111', subject: 'S', summary: 'B' },
                attempts: 1,
                claim_generation: '2',
                delivery_ref: computeStableDeliveryRef('evt-drop-before-data'),
              }],
            };
          }
          if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
          if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const transport = createLoopbackSmtpTransport({ host: '127.0.0.1', port: srv.address().port });
  t.after(() => transport.close());
  const res = await processNextEmailOutbox(mockPool, transport, { maxAttempts: 3 });

  assert.equal(mailFromAttempts, 2, 'Pre-DATA disconnect is safe to retry transiently');
  assert.equal(res.status, 'PENDING');
  assert.equal(res.uncertainOutcome, false);
});

test('J24: getEmailOutboxHealth scopes query to EMAIL_OUTBOX_EVENT_TYPES and valid recipientId UUID', async () => {
  let capturedSql = '';
  let capturedParams = null;
  await getEmailOutboxHealth({
    async query(sql, params) {
      capturedSql = String(sql);
      capturedParams = params;
      return { rows: [{ pending_count: 1, processing_count: 0, poison_count: 0, oldest_pending_age_seconds: 5 }] };
    },
  });
  assert.match(capturedSql, /event_type = ANY\(\$1::text\[\]\)/);
  assert.match(capturedSql, /recipientId.*~*/);
  assert.deepEqual(capturedParams, [EMAIL_OUTBOX_EVENT_TYPES]);
});
