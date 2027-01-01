import { createHash, randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';
import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { buildRfc8058Headers } from '../platform/moderation-filters.mjs';
import { isTransientError, retryWithBackoff } from '../platform/retry.mjs';

const CONSUMER = 'mailpit-smtp';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANDATORY_EVENTS = new Set(['VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING']);

/**
 * Intended transactional email event types. Non-email domain events
 * (e.g. OfferIssued.v1, MemberReady.v1, OnboardingDeadlineReview.v1)
 * share mf_platform.outbox_event and must never be claimed as emails.
 */
export const EMAIL_OUTBOX_EVENT_TYPES = Object.freeze([
  'APPLICATION_STATUS',
  'INTERVIEW_SCHEDULED',
  'INQUIRY_MESSAGE',
  'VAULT_SECURITY',
  'SECURITY_ALERT',
  'SOCIAL_MENTION',
  'SOCIAL_REPLY',
  'SOCIAL_QUOTE',
  'SOCIAL_FOLLOW',
  'SOCIAL_LIKE',
  'SOCIAL_REPOST',
  'ACCOUNT_WARNING',
  'MODERATION_DECISION',
  'COMPLIANCE_EXPORT',
  'NOTIFICATION_EMAIL',
]);

/**
 * Computes a deterministic, RFC-5322-safe delivery reference for an outbox event.
 * Reused across retries and reconciliation as Message-ID / Idempotency-Key.
 */
export function computeStableDeliveryRef(eventId) {
  const digest = createHash('sha256').update(`manfund:outbox:${String(eventId)}`).digest('hex').slice(0, 32);
  return `manfund-outbox-${digest}`;
}

function isTransientSmtpError(err) {
  if (!err || typeof err !== 'object') return false;
  if (isTransientError(err)) return true;
  const code = String(err.code || '').toUpperCase();
  if (code === 'ESOCKET' || code === 'ECONNECTION' || code === 'ETIMEDOUT') {
    return true;
  }
  const smtpCode = Number(err.responseCode);
  if (Number.isFinite(smtpCode)) {
    if (smtpCode >= 400 && smtpCode < 500) return true;
    if (smtpCode >= 500) return false;
  }
  return false;
}

function isAmbiguousDataPhaseError(err) {
  if (!err || typeof err !== 'object') return false;
  const smtpCode = Number(err.responseCode);
  if (Number.isFinite(smtpCode) && smtpCode >= 400) return false;
  const phase = String(err.smtpPhase || err.command || '').toUpperCase();
  return phase === 'DATA' || phase === 'DATAEND' || phase === 'BDAT';
}

/**
 * Wraps a nodemailer transport config so each sendMail() tracks whether the
 * SMTP server replied `354` to DATA (without logging addresses or bodies).
 * A socket drop/timeout after `354` with no explicit 4xx/5xx reply is tagged
 * `err.smtpPhase = 'DATA'` so callers classify it as UNKNOWN instead of
 * blindly retrying inside the same claim.
 */
function createPhaseTrackedSmtpTransport(transportOptions) {
  const probe = nodemailer.createTransport(transportOptions);
  let closed = false;
  return {
    options: transportOptions,
    transporter: probe.transporter,
    verify(...args) {
      return probe.verify(...args);
    },
    close() {
      closed = true;
      return probe.close();
    },
    async sendMail(mailOptions) {
      if (closed) {
        const err = new Error('SMTP transport is closed');
        err.code = 'ECONNECTION';
        throw err;
      }
      let enteredData = false;
      const silentPhaseLogger = {
        level() {},
        trace() {},
        info() {},
        warn() {},
        error() {},
        fatal() {},
        debug(meta, msg) {
          if (meta?.tnx === 'server' && /^354\b/.test(String(msg ?? ''))) {
            enteredData = true;
          }
        },
      };
      const sendTransport = nodemailer.createTransport({
        ...transportOptions,
        logger: silentPhaseLogger,
        debug: true,
      });
      try {
        return await sendTransport.sendMail(mailOptions);
      } catch (err) {
        if (enteredData && err && typeof err === 'object' && !err.smtpPhase) {
          const smtpCode = Number(err.responseCode);
          if (!Number.isFinite(smtpCode) || smtpCode < 400) {
            err.smtpPhase = 'DATA';
          }
        }
        throw err;
      } finally {
        try {
          sendTransport.close();
        } catch {
          // ignore close errors
        }
      }
    },
  };
}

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
  return createPhaseTrackedSmtpTransport({
    host,
    port: numPort,
    secure: false,
    connectionTimeout: 2000,
    greetingTimeout: 2000,
    socketTimeout: 3000,
  });
}

/**
 * Configurable SMTP transport for local Mailpit, staging sinks, and live SMTP.
 * - Loopback hosts (127.0.0.1 / localhost) always allowed without credentials.
 * - Non-loopback hosts require either explicit `allowNonLoopback` (e.g. staging sink
 *   with `ALLOW_NON_LOOPBACK_SMTP=1` or `MAIL_MODE=STAGING_SINK`) OR `MAIL_MODE=LIVE`
 *   with `SMTP_USER` + `SMTP_PASS` + `SMTP_FROM` and TLS (`secure` on 465 / STARTTLS otherwise).
 */
export function createSmtpTransportFromEnv(
  env = {},
  { host, port, allowNonLoopback = false } = {},
) {
  const mode = String(env.MAIL_MODE ?? 'DISABLED').trim().toUpperCase();
  const rawUrl = String(env.WORKER_SMTP_URL ?? env.SMTP_URL ?? '').trim();
  let parsedUrl = null;
  if (rawUrl) {
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new Error('INVALID_SMTP_URL');
    }
    if (parsedUrl.protocol !== 'smtp:' && parsedUrl.protocol !== 'smtps:') {
      throw new Error('INVALID_SMTP_URL');
    }
  }
  const urlPort = parsedUrl?.port
    ? Number(parsedUrl.port)
    : (parsedUrl?.protocol === 'smtps:' ? 465 : (parsedUrl ? 587 : undefined));
  const resolvedHost = String(
    host ?? parsedUrl?.hostname ?? env.WORKER_SMTP_HOST ?? env.SMTP_HOST ?? '127.0.0.1',
  ).trim().replace(/^\[|\]$/g, '');
  const resolvedPort = Number(
    port ?? urlPort ?? (env.WORKER_SMTP_PORT || env.SMTP_PORT || 1025),
  );
  if (!resolvedHost) throw new Error('SMTP_HOST_REQUIRED');
  if (!Number.isInteger(resolvedPort) || resolvedPort < 1 || resolvedPort > 65535) {
    throw new Error('INVALID_SMTP_PORT');
  }
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(resolvedHost.toLowerCase());
  const nonLoopbackFlag = allowNonLoopback ||
    String(env.ALLOW_NON_LOOPBACK_SMTP ?? '').trim() === '1' ||
    mode === 'STAGING_SINK' ||
    mode === 'LIVE';
  if (!isLoopback && !nonLoopbackFlag) {
    throw new Error('NON_LOOPBACK_SMTP_DENIED');
  }
  const user = String(env.SMTP_USER ?? (parsedUrl?.username ? decodeURIComponent(parsedUrl.username) : '')).trim();
  const pass = String(env.SMTP_PASS ?? (parsedUrl?.password ? decodeURIComponent(parsedUrl.password) : '')).trim();
  const from = String(env.SMTP_FROM ?? '').trim();
  if (mode === 'LIVE' && (!user || !pass || !from)) {
    throw new Error('SMTP_LIVE_CONFIG_REQUIRED');
  }
  const secure = parsedUrl?.protocol === 'smtps:' || resolvedPort === 465;
  const auth = user && pass ? { user, pass } : undefined;
  return createPhaseTrackedSmtpTransport({
    host: resolvedHost,
    port: resolvedPort,
    secure,
    ...(auth ? { auth } : {}),
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 5000,
  });
}

/**
 * Returns outbox queue health metrics (oldest pending age in seconds + counts)
 * so operators can distinguish an empty queue from a stalled or disabled worker.
 */
export async function getEmailOutboxHealth(workerPool) {
  const res = await workerPool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count,
       COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing_count,
       COUNT(*) FILTER (WHERE status = 'POISON')::int AS poison_count,
       COALESCE(
         EXTRACT(EPOCH FROM (clock_timestamp() - MIN(created_at) FILTER (WHERE status = 'PENDING'))),
         0
       )::float8 AS oldest_pending_age_seconds
     FROM mf_platform.outbox_event
     WHERE event_type = ANY($1::text[])
       AND jsonb_typeof(payload->'recipientId') = 'string'
       AND (payload->>'recipientId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    [EMAIL_OUTBOX_EVENT_TYPES],
  );
  const row = res?.rows?.[0] ?? {};
  return {
    pendingCount: Number(row.pending_count ?? 0),
    processingCount: Number(row.processing_count ?? 0),
    poisonCount: Number(row.poison_count ?? 0),
    oldestPendingAgeSeconds: Math.max(0, Math.round(Number(row.oldest_pending_age_seconds ?? 0))),
  };
}

/**
 * Extended outbox health including UNKNOWN (uncertain delivery outcomes) and SUPPRESSED counts,
 * scoped to intended email event types.
 */
export async function getEmailOutboxDetailedHealth(workerPool) {
  const res = await workerPool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count,
       COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing_count,
       COUNT(*) FILTER (WHERE status = 'UNKNOWN')::int AS unknown_count,
       COUNT(*) FILTER (WHERE status = 'SENT')::int AS sent_count,
       COUNT(*) FILTER (WHERE status = 'SUPPRESSED')::int AS suppressed_count,
       COUNT(*) FILTER (WHERE status = 'POISON')::int AS poison_count,
       COALESCE(
         EXTRACT(EPOCH FROM (clock_timestamp() - MIN(created_at) FILTER (WHERE status = 'PENDING'))),
         0
       )::float8 AS oldest_pending_age_seconds
     FROM mf_platform.outbox_event
     WHERE event_type = ANY($1::text[])
       AND jsonb_typeof(payload->'recipientId') = 'string'
       AND (payload->>'recipientId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    [EMAIL_OUTBOX_EVENT_TYPES],
  );
  const row = res?.rows?.[0] ?? {};
  return {
    pendingCount: Number(row.pending_count ?? 0),
    processingCount: Number(row.processing_count ?? 0),
    unknownCount: Number(row.unknown_count ?? 0),
    sentCount: Number(row.sent_count ?? 0),
    suppressedCount: Number(row.suppressed_count ?? 0),
    poisonCount: Number(row.poison_count ?? 0),
    oldestPendingAgeSeconds: Math.max(0, Math.round(Number(row.oldest_pending_age_seconds ?? 0))),
  };
}

async function releaseSafely(client, discard = false) {
  if (!client) return;
  try {
    client.release(discard);
  } catch {
    // ignore release errors on already-discarded clients
  }
}

async function writeFencedStatusOnFreshClient(
  workerPool,
  {
    eventId,
    claimGeneration,
    status,
    lastError = null,
    reconciliationNote = null,
    smtpMessageId = null,
    acceptedAtNow = false,
    retryAfterSeconds = 0,
    recordDelivery = false,
    deliveryRef = null,
  },
) {
  let client = null;
  let discard = false;
  try {
    client = await workerPool.connect();
    await client.query('BEGIN');
    const sets = [
      'status = $3',
      'lease_until = NULL',
      'claimed_by = NULL',
      'claim_token = NULL',
      'last_error = $4',
      'updated_at = clock_timestamp()',
    ];
    const params = [eventId, claimGeneration, status, lastError];
    let idx = 5;

    if (reconciliationNote !== null) {
      sets.push(`reconciliation_note = $${idx}`);
      params.push(String(reconciliationNote).slice(0, 300));
      idx += 1;
    }
    if (smtpMessageId !== null) {
      sets.push(`smtp_message_id = $${idx}`);
      params.push(String(smtpMessageId).slice(0, 200));
      idx += 1;
    }
    if (acceptedAtNow) {
      sets.push('accepted_at = clock_timestamp()');
    }
    if (status === 'PENDING' && Number.isFinite(Number(retryAfterSeconds)) && Number(retryAfterSeconds) > 0) {
      sets.push(`next_attempt_at = clock_timestamp() + make_interval(secs => $${idx})`);
      params.push(Math.max(1, Math.trunc(Number(retryAfterSeconds))));
      idx += 1;
    } else {
      sets.push('next_attempt_at = NULL');
    }

    const updRes = await client.query(
      `UPDATE mf_platform.outbox_event
       SET ${sets.join(', ')}
       WHERE event_id = $1
         AND status = 'PROCESSING'
         AND claim_generation = $2`,
      params,
    );
    if ((updRes?.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return { applied: false, fenced: true };
    }
    if (recordDelivery) {
      await client.query(
        `INSERT INTO mf_platform.event_delivery(consumer, event_id, delivery_ref, smtp_message_id, claim_generation)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (consumer, event_id) DO NOTHING`,
        [CONSUMER, eventId, deliveryRef, smtpMessageId, claimGeneration],
      );
    }
    await client.query('COMMIT');
    return { applied: true, fenced: false };
  } catch (err) {
    discard = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    await releaseSafely(client, discard);
  }
}

/**
 * Claims one pending (or stale-leased) intended email outbox event via FOR UPDATE SKIP LOCKED
 * with monotonic claim_generation fencing.
 *
 * Delivery semantics: AT-LEAST-ONCE with deterministic delivery_ref / Message-ID / Idempotency-Key
 * headers, optional sink dedupe lookup (`reconcileFn` or `transport.lookupDelivery`), and an
 * explicit `UNKNOWN` state when SMTP accepts mail before a failed commit. Does NOT promise
 * exactly-once SMTP.
 *
 * Never logs recipient emails or message bodies.
 */
export async function processNextEmailOutbox(
  workerPool,
  transport,
  {
    workerId = `email-worker-${process.pid}`,
    maxAttempts = 3,
    leaseSeconds = 300,
    backoffBaseSeconds = 0,
    backoffMaxSeconds = 900,
    from = 'no-reply@manfund.local',
    unsubscribeBaseUrl = null,
    retry = {},
    circuitBreaker = null,
    reconcileFn = null,
    onDlq = null,
    logger = null,
  } = {},
) {
  let client;
  let claimed;
  let discardClaim = false;
  const normalizedUnsubBase = typeof unsubscribeBaseUrl === 'string' && /^https:\/\//.test(unsubscribeBaseUrl.trim())
    ? unsubscribeBaseUrl.trim().replace(/\/+$/, '')
    : null;
  const safeWorkerId = String(workerId || `email-worker-${process.pid}`).slice(0, 160);

  try {
    client = await workerPool.connect();
    await client.query('BEGIN');
    const row = (await client.query(
      `WITH candidate AS (
         SELECT event_id
         FROM mf_platform.outbox_event
         WHERE (
             (status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= clock_timestamp()))
             OR (status = 'PROCESSING' AND lease_until < clock_timestamp())
           )
           AND event_type = ANY($2::text[])
           AND jsonb_typeof(payload->'recipientId') = 'string'
           AND (payload->>'recipientId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE mf_platform.outbox_event e
       SET status = 'PROCESSING',
           attempts = attempts + 1,
           claim_generation = COALESCE(e.claim_generation, 0) + 1,
           claimed_by = $3,
           claim_token = gen_random_uuid(),
           delivery_ref = COALESCE(e.delivery_ref, 'manfund-outbox-' || left(encode(sha256(convert_to('manfund:outbox:' || e.event_id, 'UTF8')), 'hex'), 32)),
           lease_until = clock_timestamp() + make_interval(secs => $1),
           updated_at = clock_timestamp()
       FROM candidate
       WHERE e.event_id = candidate.event_id
       RETURNING e.event_id, e.event_type, e.payload, e.attempts, e.claim_generation, e.claim_token, e.delivery_ref`,
      [leaseSeconds, EMAIL_OUTBOX_EVENT_TYPES, safeWorkerId],
    )).rows[0];
    if (!row) {
      await client.query('COMMIT');
      return { processed: false };
    }

    const claimGeneration = row.claim_generation !== undefined && row.claim_generation !== null
      ? String(row.claim_generation)
      : '1';
    const deliveryRef = row.delivery_ref
      ? String(row.delivery_ref)
      : computeStableDeliveryRef(row.event_id);

    const delivered = (await client.query(
      'SELECT 1 FROM mf_platform.event_delivery WHERE consumer=$1 AND event_id=$2',
      [CONSUMER, row.event_id],
    )).rowCount > 0;

    const recipient = delivered
      ? null
      : (await client.query('SELECT mf_platform.resolve_outbox_recipient_email($1) AS email', [row.event_id])).rows[0]?.email;

    let suppressionReason = null;
    if (!delivered && !recipient) {
      try {
        suppressionReason = (await client.query(
          'SELECT mf_platform.get_outbox_suppression_reason($1) AS reason',
          [row.event_id],
        )).rows[0]?.reason ?? 'SUPPRESSED_BY_POLICY';
      } catch {
        suppressionReason = 'SUPPRESSED_BY_POLICY';
      }
    }

    let unsubscribeHeaders = null;
    const recipientId = typeof row.payload?.recipientId === 'string' ? row.payload.recipientId.trim() : '';
    if (
      !delivered &&
      recipient &&
      normalizedUnsubBase &&
      UUID_RE.test(recipientId) &&
      !MANDATORY_EVENTS.has(String(row.event_type || '').toUpperCase())
    ) {
      const rawToken = randomBytes(24).toString('base64url');
      const tokenHash = createHash('sha256').update(rawToken).digest();
      await client.query(
        'SELECT mf_hiring.issue_email_unsubscribe_token($1::uuid, $2::text, $3::bytea)',
        [recipientId, row.event_type, tokenHash],
      );
      const unsubUrl = `${normalizedUnsubBase}/api/proxy/moderation/email/unsubscribe?token=${encodeURIComponent(rawToken)}`;
      unsubscribeHeaders = buildRfc8058Headers(unsubUrl);
    }

    await client.query('COMMIT');
    claimed = {
      ...row,
      claimGeneration,
      deliveryRef,
      alreadyDelivered: delivered,
      recipient,
      suppressionReason,
      unsubscribeHeaders,
    };
  } catch (err) {
    discardClaim = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    await releaseSafely(client, discardClaim);
  }

  // Suppressed (opted out, tombstoned account, inactive account, or unintended event) -> never email.
  if (!claimed.alreadyDelivered && !claimed.recipient) {
    const supWrite = await writeFencedStatusOnFreshClient(workerPool, {
      eventId: claimed.event_id,
      claimGeneration: claimed.claimGeneration,
      status: 'SUPPRESSED',
      lastError: claimed.suppressionReason,
      reconciliationNote: `suppressed at send time: ${claimed.suppressionReason}`,
    });
    if (supWrite.fenced) {
      return {
        processed: true,
        eventId: claimed.event_id,
        status: 'STALE_CLAIM',
        fenced: true,
        deliveryRef: claimed.deliveryRef,
      };
    }
    return {
      processed: true,
      eventId: claimed.event_id,
      status: 'SUPPRESSED',
      reason: claimed.suppressionReason,
      deliveryRef: claimed.deliveryRef,
      claimGeneration: claimed.claimGeneration,
    };
  }

  const breaker = circuitBreaker instanceof CircuitBreaker
    ? circuitBreaker
    : (circuitBreaker && typeof circuitBreaker === 'object'
      ? new CircuitBreaker({
        name: 'email-outbox-smtp',
        timeoutMs: 10_000,
        isFailure: isTransientSmtpError,
        ...circuitBreaker,
      })
      : null);

  const retryOpts = retry === false
    ? null
    : {
      maxAttempts: 2,
      baseDelayMs: 25,
      maxDelayMs: 150,
      shouldRetry: (err) => !isAmbiguousDataPhaseError(err) && isTransientSmtpError(err),
      ...(retry && typeof retry === 'object' ? retry : {}),
    };
  if (retryOpts && typeof retryOpts.shouldRetry === 'function') {
    const callerShouldRetry = retryOpts.shouldRetry;
    retryOpts.shouldRetry = (err, attempt) => !isAmbiguousDataPhaseError(err) && callerShouldRetry(err, attempt);
  }

  const lookupFn = typeof reconcileFn === 'function'
    ? reconcileFn
    : (typeof transport?.lookupDelivery === 'function'
      ? (ctx) => transport.lookupDelivery(ctx)
      : null);

  let smtpAccepted = claimed.alreadyDelivered;
  let smtpMessageId = null;
  let reconciledFromSink = false;
  let finishClient = null;
  let discardFinish = false;

  try {
    // On retry/reclaim, consult sink dedupe before re-sending when supported.
    if (!claimed.alreadyDelivered && lookupFn && Number(claimed.attempts ?? 1) > 1) {
      try {
        const check = await lookupFn({
          eventId: claimed.event_id,
          deliveryRef: claimed.deliveryRef,
          messageId: `<${claimed.deliveryRef}@manfund.local>`,
        });
        if (check?.delivered === true || check?.status === 'DELIVERED') {
          smtpAccepted = true;
          smtpMessageId = check.messageId ? String(check.messageId).slice(0, 200) : null;
          reconciledFromSink = true;
        }
      } catch (lookupErr) {
        logger?.log?.('warn', 'email_outbox.sink_lookup_failed', {
          eventId: claimed.event_id,
          deliveryRef: claimed.deliveryRef,
          error: lookupErr,
        });
      }
    }

    if (!claimed.alreadyDelivered && !reconciledFromSink && claimed.recipient) {
      const payload = claimed.payload ?? {};
      const sendOnce = () => transport.sendMail({
        from: String(from || 'no-reply@manfund.local').trim() || 'no-reply@manfund.local',
        to: claimed.recipient,
        subject: String(payload.subject ?? 'MAN-FUND update').slice(0, 160),
        text: String(payload.summary ?? payload.text ?? 'Open MAN-FUND to view this update.').slice(0, 1000),
        messageId: `<${claimed.deliveryRef}@manfund.local>`,
        headers: {
          'X-Entity-Ref-ID': claimed.event_id,
          'X-Manfund-Delivery-Ref': claimed.deliveryRef,
          'Idempotency-Key': claimed.deliveryRef,
          'X-Manfund-Event': claimed.event_type,
          ...(claimed.unsubscribeHeaders || {}),
        },
      });
      const sendWithRetry = () => (retryOpts ? retryWithBackoff(sendOnce, retryOpts) : sendOnce());
      const info = breaker ? await breaker.execute(sendWithRetry) : await sendWithRetry();
      smtpAccepted = true;
      smtpMessageId = info?.messageId ? String(info.messageId).slice(0, 200) : null;
    }

    // Fenced completion transaction: update outbox_event FIRST with claim_generation guard.
    finishClient = await workerPool.connect();
    await finishClient.query('BEGIN');
    const updRes = await finishClient.query(
      `UPDATE mf_platform.outbox_event
       SET status = 'SENT',
           lease_until = NULL,
           claimed_by = NULL,
           claim_token = NULL,
           last_error = NULL,
           next_attempt_at = NULL,
           smtp_message_id = COALESCE($3, smtp_message_id),
           accepted_at = COALESCE(accepted_at, CASE WHEN $4 THEN clock_timestamp() ELSE NULL END),
           reconciliation_note = CASE WHEN $5 THEN 'reconciled delivered via sink dedupe' ELSE reconciliation_note END,
           updated_at = clock_timestamp()
       WHERE event_id = $1
         AND status = 'PROCESSING'
         AND claim_generation = $2`,
      [claimed.event_id, claimed.claimGeneration, smtpMessageId, smtpAccepted, reconciledFromSink],
    );
    if ((updRes?.rowCount ?? 0) === 0) {
      await finishClient.query('ROLLBACK');
      logger?.log?.('warn', 'email_outbox.stale_claim_fenced', {
        eventId: claimed.event_id,
        claimGeneration: claimed.claimGeneration,
        deliveryRef: claimed.deliveryRef,
        smtpAccepted,
      });
      return {
        processed: true,
        eventId: claimed.event_id,
        status: 'STALE_CLAIM',
        fenced: true,
        uncertainOutcome: smtpAccepted && !claimed.alreadyDelivered,
        deliveryRef: claimed.deliveryRef,
        smtpMessageId,
        claimGeneration: claimed.claimGeneration,
      };
    }
    await finishClient.query(
      `INSERT INTO mf_platform.event_delivery(consumer, event_id, delivery_ref, smtp_message_id, claim_generation)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (consumer, event_id) DO NOTHING`,
      [CONSUMER, claimed.event_id, claimed.deliveryRef, smtpMessageId, claimed.claimGeneration],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      eventId: claimed.event_id,
      status: 'SENT',
      deduplicated: claimed.alreadyDelivered || reconciledFromSink,
      reconciledFromSink,
      deliveryRef: claimed.deliveryRef,
      smtpMessageId,
      claimGeneration: claimed.claimGeneration,
    };
  } catch (err) {
    const code = String(err?.code || err?.name || 'SMTP_ERROR').slice(0, 64);
    const errorMessage = String(err?.message || code).slice(0, 200);

    // ALWAYS rollback & discard a failed finishClient BEFORE acquiring a fresh client!
    if (finishClient) {
      discardFinish = true;
      try { await finishClient.query('ROLLBACK'); } catch { /* discard */ }
      await releaseSafely(finishClient, true);
      finishClient = null;
    }

    // If SMTP already accepted the message (or the socket dropped ambiguously during/after DATA),
    // record UNKNOWN rather than resetting to PENDING to avoid blind duplicate sends.
    const ambiguousDataDrop = !smtpAccepted && !claimed.alreadyDelivered && isAmbiguousDataPhaseError(err);
    const uncertainOutcome = (smtpAccepted && !claimed.alreadyDelivered) || ambiguousDataDrop;
    const isPoison = !uncertainOutcome && Number(claimed.attempts ?? 1) >= maxAttempts;
    const nextStatus = uncertainOutcome ? 'UNKNOWN' : (isPoison ? 'POISON' : 'PENDING');
    const retryDelaySeconds =
      nextStatus === 'PENDING' && Number(backoffBaseSeconds) > 0
        ? Math.min(
          Math.max(1, Math.trunc(Number(backoffMaxSeconds) || 900)),
          Math.max(1, Math.trunc(Number(backoffBaseSeconds) * (2 ** Math.max(0, Number(claimed.attempts ?? 1) - 1)))),
        )
        : 0;

    let writeResult = { applied: false, fenced: false };
    let statusWriteFailed = false;
    try {
      writeResult = await writeFencedStatusOnFreshClient(workerPool, {
        eventId: claimed.event_id,
        claimGeneration: claimed.claimGeneration,
        status: nextStatus,
        lastError: uncertainOutcome
          ? (ambiguousDataDrop ? `SMTP_DATA_PHASE_UNKNOWN:${code}` : `COMMIT_AFTER_ACCEPT_FAILED:${code}`).slice(0, 64)
          : code,
        reconciliationNote: uncertainOutcome
          ? (ambiguousDataDrop
            ? `smtp disconnect during/after DATA before reply (${code}); reconcile before resend`
            : `smtp accepted then completion failed (${code}); reconcile before resend`)
          : null,
        smtpMessageId,
        acceptedAtNow: smtpAccepted && !claimed.alreadyDelivered,
        retryAfterSeconds: retryDelaySeconds,
      });
    } catch (updateErr) {
      statusWriteFailed = true;
      logger?.log?.('error', 'email_outbox.status_write_failed', {
        eventId: claimed.event_id,
        nextStatus,
        claimGeneration: claimed.claimGeneration,
        error: updateErr,
      });
    }

    if (writeResult.fenced) {
      return {
        processed: true,
        eventId: claimed.event_id,
        status: 'STALE_CLAIM',
        fenced: true,
        uncertainOutcome,
        deliveryRef: claimed.deliveryRef,
        smtpMessageId,
        claimGeneration: claimed.claimGeneration,
      };
    }

    if (nextStatus === 'POISON' && !statusWriteFailed && typeof onDlq === 'function') {
      try {
        await onDlq({
          lane: 'critical',
          jobType: 'email',
          sourceTable: 'mf_platform.outbox_event',
          sourceId: String(claimed.event_id),
          payload: claimed.payload ?? {},
          errorCode: code,
          errorMessage,
          attempts: Number(claimed.attempts ?? maxAttempts),
        });
      } catch (dlqErr) {
        logger?.log?.('error', 'email_outbox.dlq_hook_failed', {
          eventId: claimed.event_id,
          error: dlqErr,
        });
      }
    }
    return {
      processed: true,
      eventId: claimed.event_id,
      status: nextStatus,
      uncertainOutcome,
      statusWriteFailed,
      deliveryRef: claimed.deliveryRef,
      smtpMessageId,
      claimGeneration: claimed.claimGeneration,
      retryAfterSeconds: retryDelaySeconds,
      errorCode: code,
      errorMessage,
      attempts: Number(claimed.attempts ?? 1),
      sourceTable: 'mf_platform.outbox_event',
      circuitState: breaker?.state ?? null,
    };
  } finally {
    await releaseSafely(finishClient, discardFinish);
  }
}

/**
 * Reconciles UNKNOWN outbox events against an SMTP/mail sink lookup function.
 * - `DELIVERED` -> atomically marks SENT + records event_delivery (fenced by claim_generation).
 * - `NOT_FOUND` -> atomically requeues to PENDING for safe retry (unless suppressed/tombstoned).
 * - anything else -> leaves UNKNOWN for a subsequent reconciliation pass.
 */
export async function reconcileUnknownEmailOutbox(
  workerPool,
  { reconcileFn, limit = 50, logger = null } = {},
) {
  if (typeof reconcileFn !== 'function') {
    throw new TypeError('reconcileFn is required');
  }
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 50)));
  const candidates = (await workerPool.query(
    `SELECT event_id, event_type, claim_generation, delivery_ref, smtp_message_id
     FROM mf_platform.outbox_event
     WHERE status = 'UNKNOWN'
       AND event_type = ANY($1::text[])
     ORDER BY updated_at ASC
     LIMIT $2`,
    [EMAIL_OUTBOX_EVENT_TYPES, safeLimit],
  )).rows;

  const summary = { checked: 0, markedSent: 0, requeued: 0, suppressed: 0, stillUnknown: 0 };
  for (const row of candidates) {
    summary.checked += 1;
    const deliveryRef = row.delivery_ref || computeStableDeliveryRef(row.event_id);
    let outcome;
    try {
      outcome = await reconcileFn({
        eventId: row.event_id,
        eventType: row.event_type,
        deliveryRef,
        messageId: row.smtp_message_id || `<${deliveryRef}@manfund.local>`,
      });
    } catch (err) {
      logger?.log?.('warn', 'email_outbox.reconcile_lookup_failed', {
        eventId: row.event_id,
        deliveryRef,
        error: err,
      });
      summary.stillUnknown += 1;
      continue;
    }

    const client = await workerPool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      if (outcome?.delivered === true || outcome?.status === 'DELIVERED') {
        const upd = await client.query(
          `UPDATE mf_platform.outbox_event
           SET status = 'SENT',
               lease_until = NULL,
               claimed_by = NULL,
               claim_token = NULL,
               last_error = NULL,
               next_attempt_at = NULL,
               smtp_message_id = COALESCE($3, smtp_message_id),
               accepted_at = COALESCE(accepted_at, clock_timestamp()),
               reconciliation_note = 'reconciled DELIVERED',
               updated_at = clock_timestamp()
           WHERE event_id = $1 AND status = 'UNKNOWN' AND claim_generation = $2`,
          [row.event_id, row.claim_generation, outcome.messageId ?? null],
        );
        if ((upd?.rowCount ?? 0) === 1) {
          await client.query(
            `INSERT INTO mf_platform.event_delivery(consumer, event_id, delivery_ref, smtp_message_id, claim_generation)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (consumer, event_id) DO NOTHING`,
            [CONSUMER, row.event_id, deliveryRef, outcome.messageId ?? row.smtp_message_id ?? null, row.claim_generation],
          );
          summary.markedSent += 1;
        }
      } else if (outcome?.status === 'NOT_FOUND') {
        const suppression = (await client.query(
          'SELECT mf_platform.get_outbox_suppression_reason($1) AS reason',
          [row.event_id],
        )).rows[0]?.reason ?? null;
        if (suppression) {
          const upd = await client.query(
            `UPDATE mf_platform.outbox_event
             SET status = 'SUPPRESSED',
                 lease_until = NULL,
                 claimed_by = NULL,
                 claim_token = NULL,
                 next_attempt_at = NULL,
                 last_error = $3,
                 reconciliation_note = 'suppressed during reconciliation',
                 updated_at = clock_timestamp()
             WHERE event_id = $1 AND status = 'UNKNOWN' AND claim_generation = $2`,
            [row.event_id, row.claim_generation, suppression],
          );
          if ((upd?.rowCount ?? 0) === 1) summary.suppressed += 1;
        } else {
          const upd = await client.query(
            `UPDATE mf_platform.outbox_event
             SET status = 'PENDING',
                 lease_until = NULL,
                 claimed_by = NULL,
                 claim_token = NULL,
                 next_attempt_at = NULL,
                 last_error = 'RECONCILED_NOT_FOUND',
                 reconciliation_note = 'reconciled NOT_FOUND; requeued for delivery',
                 updated_at = clock_timestamp()
             WHERE event_id = $1 AND status = 'UNKNOWN' AND claim_generation = $2`,
            [row.event_id, row.claim_generation],
          );
          if ((upd?.rowCount ?? 0) === 1) summary.requeued += 1;
        }
      } else {
        summary.stillUnknown += 1;
      }
      await client.query('COMMIT');
    } catch (err) {
      discard = true;
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
      summary.stillUnknown += 1;
      logger?.log?.('error', 'email_outbox.reconcile_write_failed', { eventId: row.event_id, error: err });
    } finally {
      await releaseSafely(client, discard);
    }
  }
  return summary;
}

/**
 * Safely replays a POISON email outbox event (refuses already-delivered or tombstoned events).
 */
export async function replayPoisonEmailOutbox(workerPool, eventId, { reason = 'manual replay' } = {}) {
  const res = await workerPool.query(
    'SELECT mf_platform.replay_poison_outbox_event($1::text, $2::text) AS result',
    [String(eventId), String(reason || 'manual replay').slice(0, 200)],
  );
  return res?.rows?.[0]?.result ?? { ok: false, reason: 'RPC_EMPTY' };
}
