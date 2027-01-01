import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { retryWithBackoff } from '../platform/retry.mjs';
import {
  buildVapidJwt,
  executePinnedPostRequest,
  getRuntimeVapidKeys,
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

function resolvePushBreaker(circuitBreaker) {
  if (!circuitBreaker) return null;
  if (circuitBreaker instanceof CircuitBreaker) return circuitBreaker;
  if (typeof circuitBreaker === 'object') {
    return new CircuitBreaker({
      name: 'web-push',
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
 * Delivers a single Web Push payload with ES256 VAPID JWT Authorization and strict SSRF protection.
 */
export async function deliverWebPushMessage(
  {
    deliveryId = null,
    endpoint,
    title = 'MAN-FUND update',
    body = '',
    targetPath = '/settings/notifications',
  },
  opts = {},
) {
  let audOrigin;
  try {
    const u = new URL(String(endpoint || ''));
    audOrigin = `${u.protocol}//${u.host}`;
  } catch {
    return { ok: false, transient: false, blockedSsrf: true, statusCode: 0, reason: 'INVALID_PUSH_ENDPOINT' };
  }

  const keys = opts.vapidKeys ?? getRuntimeVapidKeys();
  const jwt = buildVapidJwt({
    audience: audOrigin,
    subject: opts.subject || 'mailto:moderation@manfund.invalid',
    privateKey: keys.privateKey,
  });

  const payloadJson = JSON.stringify({
    deliveryId,
    title: String(title ?? 'MAN-FUND update').slice(0, 160),
    body: String(body ?? '').slice(0, 500),
    targetPath: String(targetPath ?? '/settings/notifications'),
  });

  const requestOpts = {
    url: endpoint,
    body: payloadJson,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      authorization: `vapid t=${jwt}, k=${keys.publicKeyBase64Url}`,
      ttl: '86400',
      urgency: 'normal',
    },
    dnsLookup: opts.dnsLookup,
    testLoopbackTransport: opts.testLoopbackTransport,
    timeoutMs: opts.timeoutMs ?? 5000,
  };

  const breaker = resolvePushBreaker(opts.circuitBreaker);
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
        const err = new Error(outcome.reason || 'PUSH_TRANSIENT_FAILURE');
        err.code = outcome.reason || 'PUSH_TRANSIENT_FAILURE';
        err.transient = true;
        err.status = outcome.statusCode;
        err.pushOutcome = outcome;
        throw err;
      }
      return outcome;
    };
    const runWithRetry = () => (retryOpts ? retryWithBackoff(runAttempt, retryOpts) : runAttempt());
    try {
      res = breaker ? await breaker.execute(runWithRetry) : await runWithRetry();
    } catch (err) {
      if (err?.pushOutcome) {
        res = err.pushOutcome;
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
    vapidJwt: jwt,
    vapidPublicKey: keys.publicKeyBase64Url,
  };
}

/**
 * Claims one pending Web Push delivery via mf_hiring.claim_next_web_push(),
 * executes delivery outside any DB lock, and records completion via mf_hiring.complete_web_push().
 */
export async function processNextWebPushDelivery(poolOrClient, opts = {}) {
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
    const { rows } = await client.query('SELECT mf_hiring.claim_next_web_push() AS claimed');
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

  const verdict = await deliverWebPushMessage({
    deliveryId,
    endpoint: claimed.endpoint,
    title: claimed.title,
    body: claimed.body,
    targetPath: claimed.targetPath ?? claimed.target_path ?? '/settings/notifications',
  }, opts);

  const prevAttempts = Number(claimed.attempts ?? 0);
  const nextAttempts = prevAttempts + 1;
  let rpcOutcome;
  let resultStatus;
  let retryAfterSeconds = null;

  if (verdict.ok) {
    rpcOutcome = 'SENT';
    resultStatus = 'SENT';
  } else if (verdict.blockedSsrf || verdict.statusCode === 404 || verdict.statusCode === 410) {
    rpcOutcome = 'GONE';
    resultStatus = 'DISCARDED';
  } else if (verdict.transient && nextAttempts < maxAttempts) {
    rpcOutcome = 'RETRY';
    resultStatus = 'PENDING';
    retryAfterSeconds = Math.min(3600, 30 * (2 ** Math.max(0, prevAttempts)));
  } else {
    rpcOutcome = 'FAILED';
    resultStatus = 'FAILED';
  }

  let finishClient;
  let discardFinish = false;
  try {
    finishClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await finishClient.query('BEGIN');
    await assertProcessorSession(finishClient);
    await finishClient.query(
      'SELECT mf_hiring.complete_web_push($1::uuid, $2::text, $3::integer, $4::text, $5::integer) AS ok',
      [
        deliveryId,
        rpcOutcome,
        verdict.statusCode || null,
        verdict.ok ? null : String(verdict.reason || 'PUSH_DELIVERY_FAILED').slice(0, 200),
        retryAfterSeconds,
      ],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      deliveryId,
      subscriptionId: claimed.subscriptionId ?? claimed.subscription_id ?? null,
      status: resultStatus,
      statusCode: verdict.statusCode || null,
      reason: verdict.ok ? null : verdict.reason,
      attempts: nextAttempts,
      sourceTable: 'mf_hiring.web_push_delivery',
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
