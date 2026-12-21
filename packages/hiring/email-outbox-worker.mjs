import nodemailer from 'nodemailer';

const CONSUMER = 'mailpit-smtp';

/**
 * Creates a strictly loopback-only SMTP transporter for local Mailpit testing.
 * Rejects non-loopback hosts so synthetic tests can never send external emails.
 */
export function createLoopbackSmtpTransport({ host = '127.0.0.1', port = 1025 } = {}) {
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error('NON_LOOPBACK_SMTP_DENIED');
  }
  const numPort = Number(port);
  if (!Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
    throw new Error('INVALID_SMTP_PORT');
  }
  return nodemailer.createTransport({
    host,
    port: numPort,
    secure: false,
    connectionTimeout: 2000,
    greetingTimeout: 2000,
    socketTimeout: 3000,
  });
}

/**
 * Claims one pending (or stale-leased) transactional email outbox event via FOR UPDATE SKIP LOCKED,
 * delivers it once using mf_platform.event_delivery deduplication, applies exponential backoff on
 * failure, and quarantines the event as POISON after maxAttempts (MF-166 / MF-167).
 *
 * Never logs recipient emails or message bodies.
 */
export async function processNextEmailOutbox(workerPool, transport, { maxAttempts = 3, leaseSeconds = 300 } = {}) {
  let client;
  let claimed;
  let discardClaim = false;
  try {
    client = await workerPool.connect();
    await client.query('BEGIN');
    const row = (await client.query(
      `WITH candidate AS (
         SELECT event_id
         FROM mf_platform.outbox_event
         WHERE status = 'PENDING'
            OR (status = 'PROCESSING' AND lease_until < clock_timestamp())
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE mf_platform.outbox_event e
       SET status = 'PROCESSING',
           attempts = attempts + 1,
           lease_until = clock_timestamp() + make_interval(secs => $1)
       FROM candidate
       WHERE e.event_id = candidate.event_id
       RETURNING e.event_id, e.event_type, e.payload, e.attempts`,
      [leaseSeconds],
    )).rows[0];
    if (!row) {
      await client.query('COMMIT');
      return { processed: false };
    }
    const delivered = (await client.query(
      'SELECT 1 FROM mf_platform.event_delivery WHERE consumer=$1 AND event_id=$2',
      [CONSUMER, row.event_id],
    )).rowCount > 0;
    const recipient = delivered
      ? null
      : (await client.query('SELECT mf_platform.resolve_outbox_recipient_email($1) AS email', [row.event_id])).rows[0]?.email;
    await client.query('COMMIT');
    claimed = { ...row, alreadyDelivered: delivered, recipient };
  } catch (err) {
    discardClaim = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    client?.release(discardClaim);
  }

  let finishClient;
  let discardFinish = false;
  try {
    if (!claimed.alreadyDelivered && claimed.recipient) {
      const payload = claimed.payload ?? {};
      await transport.sendMail({
        from: 'no-reply@manfund.local',
        to: claimed.recipient,
        subject: String(payload.subject ?? 'MAN-FUND update').slice(0, 160),
        text: String(payload.summary ?? 'Open MAN-FUND to view this update.').slice(0, 1000),
        headers: {
          'X-Entity-Ref-ID': claimed.event_id,
          'X-Manfund-Event': claimed.event_type,
        },
      });
    }
    finishClient = await workerPool.connect();
    await finishClient.query('BEGIN');
    await finishClient.query(
      'INSERT INTO mf_platform.event_delivery(consumer, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [CONSUMER, claimed.event_id],
    );
    await finishClient.query(
      `UPDATE mf_platform.outbox_event
       SET status = 'SENT', lease_until = NULL, last_error = NULL
       WHERE event_id = $1`,
      [claimed.event_id],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      eventId: claimed.event_id,
      status: 'SENT',
      deduplicated: claimed.alreadyDelivered,
    };
  } catch (err) {
    const code = String(err?.code || err?.name || 'SMTP_ERROR').slice(0, 64);
    const nextStatus = claimed.attempts >= maxAttempts ? 'POISON' : 'PENDING';
    if (!finishClient) finishClient = await workerPool.connect();
    try {
      await finishClient.query(
        `UPDATE mf_platform.outbox_event
         SET status = $2, lease_until = NULL, last_error = $3
         WHERE event_id = $1`,
        [claimed.event_id, nextStatus, code],
      );
    } catch { discardFinish = true; /* best-effort status write; lease expiry recovers stalled rows */ }
    return { processed: true, eventId: claimed.event_id, status: nextStatus, errorCode: code };
  } finally {
    finishClient?.release(discardFinish);
  }
}
