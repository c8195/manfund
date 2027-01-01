import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { signWebhookPayload } from '../platform/moderation-filters.mjs';
import { retryWithBackoff } from '../platform/retry.mjs';
import {
  buildWebhookAad,
  createWebhookKeyRing,
  executePinnedPostRequest,
} from './moderation.mjs';

const DEFAULT_MAX_ATTEMPTS = 4;

async function assertProcessorSession(client) {
  const guard = await client.query(
    `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
  );
  if (!guard.rows[0]?.ok) {
    throw new Error('UNSAFE_WORKER_POOL');
  }
}

function resolveWebhookBreaker(circuitBreaker) {
  if (!circuitBreaker) return null;
  if (circuitBreaker instanceof CircuitBreaker) return circuitBreaker;
  if (typeof circuitBreaker === 'object') {
    return new CircuitBreaker({
      name: 'webhook',
      timeoutMs: 6_000,
      failureThreshold: 5,
      volumeThreshold: 5,
      resetTimeoutMs: 15_000,
      isFailure: (err) => Boolean(err?.transient || err?.code === 'CIRCUIT_TIMEOUT'),
      ...circuitBreaker,
    });
  }
  return null;
}

/**
 * Signs and delivers an outbound webhook payload with HMAC-SHA256 (`t=...,v1=...`)
 * and strict SSRF + DNS-rebinding protection.
 */
export async function deliverSignedWebhook(
  {
    deliveryId = null,
    webhookId,
    ownerId,
    targetUrl,
    eventType,
    payloadJson,
    secretEnvelope = null,
    secret = null,
  },
  opts = {},
) {
  let plainSecret = typeof secret === 'string' && secret ? secret : null;
  if (!plainSecret) {
    if (!secretEnvelope) {
      return { ok: false, transient: false, blockedSsrf: false, statusCode: 0, reason: 'MISSING_WEBHOOK_SECRET' };
    }
    const keyRing = opts.keyRing ?? createWebhookKeyRing();
    try {
      plainSecret = keyRing.decrypt(secretEnvelope, buildWebhookAad(webhookId, ownerId));
    } catch {
      return { ok: false, transient: false, blockedSsrf: false, statusCode: 0, reason: 'SECRET_DECRYPT_FAILED' };
    }
  }

  const rawBody = typeof payloadJson === 'string' ? payloadJson : JSON.stringify(payloadJson ?? {});
  const timestampSec = Number.isFinite(Number(opts.nowSec))
    ? Math.trunc(Number(opts.nowSec))
    : Math.floor(Date.now() / 1000);
  const signatureHeader = signWebhookPayload(plainSecret, timestampSec, rawBody);

  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-manfund-signature-256': signatureHeader,
    'x-manfund-event': String(eventType || 'moderation.event'),
  };
  if (deliveryId) {
    headers['x-manfund-delivery'] = String(deliveryId);
  }

  const requestOpts = {
    url: targetUrl,
    body: rawBody,
    headers,
    dnsLookup: opts.dnsLookup,
    testLoopbackTransport: opts.testLoopbackTransport,
    timeoutMs: opts.timeoutMs ?? 5000,
  };

  const breaker = resolveWebhookBreaker(opts.circuitBreaker);
  const retryOpts = opts.retry && typeof opts.retry === 'object'
    ? {
      maxAttempts: 2,
      baseDelayMs: 50,
      maxDelayMs: 300,
      shouldRetry: (err) => Boolean(err?.transient),
      ...opts.retry,
    }
    : null;

  let res;
  if (breaker || retryOpts) {
    const runAttempt = async () => {
      const outcome = await executePinnedPostRequest(requestOpts);
      if (!outcome.ok && outcome.transient) {
        const err = new Error(outcome.reason || 'WEBHOOK_TRANSIENT_FAILURE');
        err.code = outcome.reason || 'WEBHOOK_TRANSIENT_FAILURE';
        err.transient = true;
        err.status = outcome.statusCode;
        err.webhookOutcome = outcome;
        throw err;
      }
      return outcome;
    };
    const runWithRetry = () => (retryOpts ? retryWithBackoff(runAttempt, retryOpts) : runAttempt());
    try {
      res = breaker ? await breaker.execute(runWithRetry) : await runWithRetry();
    } catch (err) {
      if (err?.webhookOutcome) {
        res = err.webhookOutcome;
      } else {
        res = {
          ok: false,
          transient: true,
          blockedSsrf: false,
          statusCode: 0,
          reason: String(err?.code || err?.message || 'CIRCUIT_OPEN').slice(0, 64),
        };
      }
    }
  } else {
    res = await executePinnedPostRequest(requestOpts);
  }

  return {
    ...res,
    circuitState: breaker?.state ?? null,
    signatureHeader,
    timestampSec,
  };
}

/**
 * Claims one pending outbound webhook delivery via mf_platform.claim_next_webhook_delivery(),
 * decrypts the secret using KeyRing + AAD, delivers outside DB lock, and records completion.
 */
export async function processNextWebhookDelivery(poolOrClient, opts = {}) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';
  const maxAttempts = Number(opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);

  let client;
  let discard = false;
  let claimed = null;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query('SELECT mf_platform.claim_next_webhook_delivery() AS claimed');
    claimed = rows[0]?.claimed ?? null;
    await client.query('COMMIT');
  } catch (err) {
    discard = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && client) client.release(discard);
  }

  const deliveryId = claimed?.deliveryId ?? claimed?.id ?? null;
  if (!deliveryId) {
    return { processed: false, status: 'IDLE' };
  }

  const verdict = await deliverSignedWebhook({
    deliveryId,
    webhookId: claimed.webhookId ?? claimed.webhook_id,
    ownerId: claimed.ownerId ?? claimed.owner_id,
    targetUrl: claimed.targetUrl ?? claimed.target_url,
    eventType: claimed.eventType ?? claimed.event_type,
    payloadJson: claimed.payload ?? claimed.payloadJson ?? claimed.payload_json ?? {},
    secretEnvelope: claimed.secretEnvelope ?? claimed.secret_envelope ?? null,
  }, opts);

  const prevAttempts = Number(claimed.attempts ?? 0);
  const nextAttempts = prevAttempts + 1;
  let rpcStatus;
  let resultStatus;
  let retryAfterSeconds = null;

  if (verdict.ok) {
    rpcStatus = 'SENT';
    resultStatus = 'SENT';
  } else if (verdict.blockedSsrf) {
    rpcStatus = 'BLOCKED_SSRF';
    resultStatus = 'BLOCKED_SSRF';
  } else if (verdict.transient && nextAttempts < maxAttempts) {
    rpcStatus = 'RETRY';
    resultStatus = 'PENDING';
    retryAfterSeconds = Math.min(3600, 30 * (2 ** Math.max(0, prevAttempts)));
  } else {
    rpcStatus = 'FAILED';
    resultStatus = 'FAILED';
  }

  let finishClient;
  let discardFinish = false;
  try {
    finishClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await finishClient.query('BEGIN');
    await assertProcessorSession(finishClient);
    await finishClient.query(
      'SELECT mf_platform.complete_webhook_delivery($1::uuid, $2::text, $3::integer, $4::text, $5::integer) AS ok',
      [
        deliveryId,
        rpcStatus,
        verdict.statusCode || null,
        verdict.ok ? null : String(verdict.reason || 'WEBHOOK_DELIVERY_FAILED').slice(0, 200),
        retryAfterSeconds,
      ],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      deliveryId,
      webhookId: claimed.webhookId ?? claimed.webhook_id ?? null,
      status: resultStatus,
      httpStatus: verdict.statusCode || null,
      reason: verdict.ok ? null : verdict.reason,
      attempts: nextAttempts,
      sourceTable: 'mf_platform.outbound_webhook_delivery',
      transient: Boolean(verdict.transient),
      blockedSsrf: Boolean(verdict.blockedSsrf),
      circuitState: verdict.circuitState ?? null,
    };
  } catch (err) {
    discardFinish = true;
    if (finishClient) {
      try { await finishClient.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && finishClient) finishClient.release(discardFinish);
  }
}
