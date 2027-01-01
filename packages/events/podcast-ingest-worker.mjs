import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { retryWithBackoff } from '../platform/retry.mjs';
import {
  deduplicatePodcastEpisodes,
  fetchSafePodcastFeed,
  isSsrfErrorCode,
  parsePodcastFeedXml,
} from './podcasts-rss.mjs';

async function assertProcessorSession(client) {
  const guard = await client.query(
    `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
  );
  if (!guard.rows[0]?.ok) {
    throw new Error('UNSAFE_WORKER_POOL');
  }
}

function isTransientFeedResult(fetched) {
  if (!fetched || fetched.ok || fetched.blockedSsrf) return false;
  const status = Number(fetched.statusCode ?? 0);
  return status === 0 || status === 429 || status >= 500;
}

function resolvePodcastBreaker(circuitBreaker) {
  if (!circuitBreaker) return null;
  if (circuitBreaker instanceof CircuitBreaker) return circuitBreaker;
  if (typeof circuitBreaker === 'object') {
    return new CircuitBreaker({
      name: 'podcast-ingest',
      timeoutMs: 8_000,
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
 * Claims one QUEUED podcast ingest job via mf_events.claim_next_podcast_ingest(),
 * fetches and parses RSS/Atom XML strictly outside any DB lock/transaction,
 * and completes via mf_events.complete_podcast_ingest().
 */
export async function processNextPodcastIngest(workerPool, opts = {}) {
  if (!workerPool) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof workerPool.connect === 'function';

  let claimClient;
  let discardClaim = false;
  let claimed = null;
  try {
    claimClient = isPool ? await workerPool.connect() : workerPool;
    await claimClient.query('BEGIN');
    await assertProcessorSession(claimClient);
    const { rows } = await claimClient.query('SELECT mf_events.claim_next_podcast_ingest() AS claimed');
    claimed = rows[0]?.claimed ?? null;
    await claimClient.query('COMMIT');
  } catch (err) {
    discardClaim = true;
    if (claimClient) {
      try { await claimClient.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && claimClient) claimClient.release(discardClaim);
  }

  const showId = claimed?.id ?? null;
  if (!showId) {
    return { processed: false, status: 'IDLE' };
  }

  const breaker = resolvePodcastBreaker(opts.circuitBreaker);
  const retryOpts = opts.retry && typeof opts.retry === 'object'
    ? {
      maxAttempts: 2,
      baseDelayMs: 50,
      maxDelayMs: 300,
      shouldRetry: (err) => Boolean(err?.transient),
      ...opts.retry,
    }
    : null;

  let completeStatus = 'FAILED';
  let errorMsg = null;
  let episodes = [];
  let transientFailure = false;

  try {
    let fetched;
    if (breaker || retryOpts) {
      const fetchOnce = async () => {
        const res = await fetchSafePodcastFeed(claimed.feedUrl, opts);
        if (isTransientFeedResult(res)) {
          const err = new Error(res.reason || 'RSS_FETCH_FAILED');
          err.code = res.reason || 'RSS_FETCH_FAILED';
          err.transient = true;
          err.status = res.statusCode;
          err.fetchedResult = res;
          throw err;
        }
        return res;
      };
      const fetchWithRetry = () => (retryOpts ? retryWithBackoff(fetchOnce, retryOpts) : fetchOnce());
      try {
        fetched = breaker ? await breaker.execute(fetchWithRetry) : await fetchWithRetry();
      } catch (err) {
        if (err?.fetchedResult) {
          fetched = err.fetchedResult;
          transientFailure = true;
        } else {
          fetched = {
            ok: false,
            blockedSsrf: false,
            statusCode: 0,
            reason: String(err?.code || err?.message || 'CIRCUIT_OPEN').slice(0, 64),
            body: '',
          };
          transientFailure = true;
        }
      }
    } else {
      fetched = await fetchSafePodcastFeed(claimed.feedUrl, opts);
      transientFailure = isTransientFeedResult(fetched);
    }

    if (!fetched.ok) {
      completeStatus = fetched.blockedSsrf || isSsrfErrorCode(fetched.reason) ? 'BLOCKED_SSRF' : 'FAILED';
      errorMsg = String(fetched.reason || 'RSS_FETCH_FAILED').slice(0, 400);
    } else {
      const parsed = parsePodcastFeedXml(fetched.body, opts);
      const deduped = deduplicatePodcastEpisodes(parsed.episodes, []);
      episodes = deduped.episodes;
      completeStatus = 'SUCCEEDED';
    }
  } catch (err) {
    const code = String(err?.code || err?.message || 'RSS_PARSE_FAILED').slice(0, 400);
    completeStatus = isSsrfErrorCode(code) ? 'BLOCKED_SSRF' : 'FAILED';
    errorMsg = code;
    episodes = [];
  }

  let finishClient;
  let discardFinish = false;
  try {
    finishClient = isPool ? await workerPool.connect() : workerPool;
    await finishClient.query('BEGIN');
    await assertProcessorSession(finishClient);
    const { rows } = await finishClient.query(
      'SELECT mf_events.complete_podcast_ingest($1::uuid, $2::text, $3::text, $4::jsonb) AS result',
      [showId, completeStatus, errorMsg, JSON.stringify(episodes)],
    );
    await finishClient.query('COMMIT');
    const res = rows[0]?.result ?? {};
    return {
      processed: true,
      showId,
      slug: claimed.slug,
      status: completeStatus,
      error: errorMsg,
      insertedCount: Number(res.insertedCount ?? 0),
      deduplicatedCount: Number(res.deduplicatedCount ?? 0),
      sourceTable: 'mf_events.podcast_show',
      transient: transientFailure,
      blockedSsrf: completeStatus === 'BLOCKED_SSRF',
      circuitState: breaker?.state ?? null,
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

/**
 * MF-076 fail-closed hourly catalog ingest tick.
 * Invokes mf_events.run_scheduled_catalog_ingest(p_force), which stays SKIPPED_LICENSE_DISABLED
 * (or THROTTLED_HOURLY if invoked within 1h without force) and makes zero external calls.
 */
export async function runScheduledCatalogIngest(workerPool, { force = false } = {}) {
  if (!workerPool) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof workerPool.connect === 'function';
  let client;
  let discard = false;
  try {
    client = isPool ? await workerPool.connect() : workerPool;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query(
      'SELECT mf_events.run_scheduled_catalog_ingest($1::boolean) AS result',
      [Boolean(force)],
    );
    await client.query('COMMIT');
    return rows[0]?.result ?? { status: 'SKIPPED_LICENSE_DISABLED', sourcesChecked: 0 };
  } catch (err) {
    discard = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && client) client.release(discard);
  }
}
