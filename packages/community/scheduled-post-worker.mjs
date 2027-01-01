import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_RETRY_SECONDS = 30;
const MAX_RETRY_SECONDS = 300;

const PERMANENT_SQLSTATES = new Set([
  '42501', // insufficient_privilege / FORBIDDEN / ACCOUNT_INACTIVE / NOT_CHANNEL_MEMBER
  '22023', // invalid_parameter_value / CHANNEL_REQUIRED / INVALID_BODY
  '22P02', // invalid_text_representation
  '23503', // foreign_key_violation
  '23514', // check_violation
]);

const PERMANENT_ERROR_PATTERN =
  /\b(?:FORBIDDEN|ACCOUNT_INACTIVE|NOT_CHANNEL_MEMBER|CHANNEL_REQUIRED|CHANNEL_NOT_FOUND|CHANNEL_ARCHIVED|SCHEDULED_POST_NOT_FOUND|SCHEDULED_POST_NOT_PENDING|INVALID_BODY)\b/i;

function isPermanentDeliveryError(err) {
  const code = String(err?.code || '');
  if (PERMANENT_SQLSTATES.has(code)) {
    return true;
  }
  const msg = String(err?.message || '');
  return PERMANENT_ERROR_PATTERN.test(msg);
}

function formatErrorReason(err) {
  const raw = err?.message || err?.code || 'DELIVERY_FAILED';
  return String(raw).slice(0, 200);
}

async function assertProcessorSession(client) {
  const guard = await client.query(
    `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
  );
  if (!guard.rows[0]?.ok) {
    throw new Error('UNSAFE_WORKER_POOL');
  }
}

/**
 * Claims at most one due scheduled_post in a dedicated committed transaction so
 * attempts and lease_until are preserved even if delivery fails, then delivers
 * the post in a second transaction or records failure/retry via fail_scheduled_post.
 */
export async function processNextScheduledPost(poolOrClient, opts = {}) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';
  const maxAttempts = Math.max(1, Number(opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const baseRetrySeconds = Math.max(1, Number(opts.retrySeconds ?? DEFAULT_RETRY_SECONDS));

  // Transaction 1: Claim due scheduled post (committed immediately).
  let claimClient;
  let discardClaim = false;
  let claimed = null;
  try {
    claimClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await claimClient.query('BEGIN');
    await assertProcessorSession(claimClient);
    const { rows } = await claimClient.query(
      'SELECT mf_community.claim_next_scheduled_post() AS claimed',
    );
    claimed = rows[0]?.claimed ?? null;
    await claimClient.query('COMMIT');
  } catch (err) {
    discardClaim = true;
    if (claimClient) {
      try {
        await claimClient.query('ROLLBACK');
      } catch {
        // Discard broken client on rollback failure.
      }
    }
    throw err;
  } finally {
    if (isPool && claimClient) {
      claimClient.release(discardClaim);
    }
  }

  if (!claimed || !claimed.id) {
    return { processed: false, status: 'idle' };
  }

  // Transaction 2: Deliver claimed post independently from claim commit.
  let deliverClient;
  let discardDeliver = false;
  let deliverError = null;
  try {
    deliverClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await deliverClient.query('BEGIN');
    const { rows } = await deliverClient.query(
      'SELECT mf_community.deliver_scheduled_post($1) AS delivered',
      [claimed.id],
    );
    const delivered = rows[0]?.delivered ?? null;
    if (!delivered) {
      throw new Error('DELIVER_EMPTY_RESULT');
    }
    await deliverClient.query('COMMIT');
    return {
      processed: true,
      status: 'sent',
      scheduledPostId: delivered.scheduledPostId ?? claimed.id,
      sentPostId: delivered.sentPostId ?? null,
      nextScheduledId: delivered.nextScheduledId ?? null,
    };
  } catch (err) {
    deliverError = err;
    if (deliverClient) {
      try {
        await deliverClient.query('ROLLBACK');
      } catch {
        discardDeliver = true;
      }
    }
  } finally {
    if (isPool && deliverClient) {
      deliverClient.release(discardDeliver);
    }
  }

  // If another worker or owner cancel changed status before delivery locked the row, skip without failing.
  const errMessage = formatErrorReason(deliverError);
  if (/\bSCHEDULED_POST_NOT_PENDING\b/i.test(errMessage)) {
    return {
      processed: false,
      status: 'skipped',
      scheduledPostId: claimed.id,
      reason: 'SCHEDULED_POST_NOT_PENDING',
    };
  }

  // Transaction 3: Record failure / bounded retry via fail_scheduled_post.
  const attempts = Math.max(1, Number(claimed.attempts ?? 1));
  const permanent = isPermanentDeliveryError(deliverError);
  const shouldRetry = !permanent && attempts < maxAttempts;
  const retrySeconds = shouldRetry
    ? Math.min(MAX_RETRY_SECONDS, baseRetrySeconds * (2 ** Math.max(0, attempts - 1)))
    : null;

  let failClient;
  let discardFail = false;
  try {
    failClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await failClient.query('BEGIN');
    await failClient.query(
      'SELECT mf_community.fail_scheduled_post($1, $2, $3) AS ok',
      [claimed.id, errMessage, retrySeconds],
    );
    await failClient.query('COMMIT');
    return {
      processed: true,
      status: shouldRetry ? 'retried' : 'failed',
      scheduledPostId: claimed.id,
      reason: errMessage,
    };
  } catch (err) {
    discardFail = true;
    if (failClient) {
      try {
        await failClient.query('ROLLBACK');
      } catch {
        // Discard broken client on rollback failure.
      }
    }
    throw err;
  } finally {
    if (isPool && failClient) {
      failClient.release(discardFail);
    }
  }
}

/**
 * Sweeps all overdue revealed burn-on-read / ephemeral posts as mf_processor.
 */
export async function sweepExpiredBurnPosts(poolOrClient) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';

  let client;
  let discard = false;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query(
      'SELECT mf_community.sweep_expired_burn_posts() AS burned_count',
    );
    await client.query('COMMIT');
    return {
      burnedCount: Number(rows[0]?.burned_count ?? 0),
    };
  } catch (err) {
    discard = true;
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Discard broken client on rollback failure.
      }
    }
    throw err;
  } finally {
    if (isPool && client) {
      client.release(discard);
    }
  }
}

/**
 * Sweeps all expired creative polls (setting closed_at = clock_timestamp()) as mf_processor.
 */
export async function sweepExpiredPolls(poolOrClient) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';

  let client;
  let discard = false;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query(
      'SELECT mf_community.sweep_expired_polls() AS closed_count',
    );
    await client.query('COMMIT');
    return {
      closedCount: Number(rows[0]?.closed_count ?? 0),
    };
  } catch (err) {
    discard = true;
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Discard broken client on rollback failure.
      }
    }
    throw err;
  } finally {
    if (isPool && client) {
      client.release(discard);
    }
  }
}
