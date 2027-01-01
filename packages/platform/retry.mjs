const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ABORT_ERR',
  'CIRCUIT_TIMEOUT',
]);

const TRANSIENT_PG_SQLSTATES = new Set([
  '40001',
  '40P01',
  '53300',
  '57P01',
  '08006',
  '08003',
  '08001',
]);

const NON_RETRYABLE_PREFIXES = [
  'SSRF_',
  'EGRESS_',
  'VALIDATION_',
  'INVALID_',
  'AUTH_',
];

const NON_RETRYABLE_CODES = new Set([
  'FORBIDDEN',
  'UNAUTHORIZED',
  'BAD_REQUEST',
  'NOT_FOUND',
  'CONFLICT',
  'CIRCUIT_OPEN',
]);

function createAbortError(reason) {
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Operation aborted');
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

function defaultSleep(ms, { signal } = {}) {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal.reason));
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal.reason));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * Computes bounded exponential backoff delay with symmetric jitter.
 */
export function computeBackoffDelayMs({
  attempt = 1,
  baseDelayMs = 100,
  maxDelayMs = 10_000,
  jitterRatio = 0.25,
  random = Math.random,
} = {}) {
  const safeBase = Number.isFinite(baseDelayMs) && baseDelayMs >= 0 ? baseDelayMs : 100;
  const safeMax = Number.isFinite(maxDelayMs) && maxDelayMs >= 0 ? maxDelayMs : 10_000;
  const safeJitter = Number.isFinite(jitterRatio) ? Math.min(1, Math.max(0, jitterRatio)) : 0.25;
  const safeAttempt = Number.isFinite(attempt) ? Math.max(1, Math.trunc(attempt)) : 1;
  const expDelay = Math.min(safeMax, safeBase * (2 ** (safeAttempt - 1)));
  if (expDelay <= 0 || safeJitter === 0) {
    return Math.round(expDelay);
  }
  const r = Number(random());
  const unit = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5;
  const multiplier = 1 + ((unit * 2) - 1) * safeJitter;
  return Math.max(0, Math.min(safeMax, Math.round(expDelay * multiplier)));
}

/**
 * Classifies whether an error represents a transient network, HTTP, or PostgreSQL fault.
 */
export function isTransientError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.transient === false || err.callerAborted === true) return false;

  const code = typeof err.code === 'string' ? err.code.trim() : '';
  const causeCode = typeof err.cause?.code === 'string' ? err.cause.code.trim() : '';
  const sqlState = typeof err.sqlState === 'string' ? err.sqlState.trim() : '';

  for (const candidate of [code, causeCode]) {
    if (!candidate) continue;
    if (NON_RETRYABLE_CODES.has(candidate)) return false;
    if (NON_RETRYABLE_PREFIXES.some(prefix => candidate.startsWith(prefix))) return false;
  }

  const rawStatus = err.status ?? err.statusCode ?? err.response?.status;
  if (typeof rawStatus === 'number' && Number.isFinite(rawStatus)) {
    if (rawStatus === 429) return true;
    if (rawStatus >= 500 && rawStatus < 600) return true;
    if (rawStatus >= 400 && rawStatus < 500) return false;
  }

  if (err.transient === true) return true;
  if (err.name === 'TimeoutError') return true;

  if (TRANSIENT_ERROR_CODES.has(code) || TRANSIENT_ERROR_CODES.has(causeCode)) {
    return true;
  }
  if (TRANSIENT_PG_SQLSTATES.has(code) || TRANSIENT_PG_SQLSTATES.has(sqlState)) {
    return true;
  }
  return false;
}

/**
 * Executes `fn` with bounded exponential backoff + jitter and AbortSignal support.
 */
export async function retryWithBackoff(fn, options = {}) {
  if (typeof fn !== 'function') {
    throw new TypeError('retryWithBackoff requires a function');
  }
  const {
    maxAttempts = 3,
    baseDelayMs = 100,
    maxDelayMs = 5_000,
    jitterRatio = 0.25,
    shouldRetry = isTransientError,
    onRetry = null,
    signal = undefined,
    random = Math.random,
    sleep = defaultSleep,
  } = options ?? {};

  const attempts = Number.isFinite(maxAttempts) ? Math.max(1, Math.trunc(maxAttempts)) : 3;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (signal?.aborted) {
      throw createAbortError(signal.reason);
    }
    try {
      return await fn(attempt);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      const canRetry = attempt < attempts && Boolean(shouldRetry(err, attempt));
      if (!canRetry) {
        throw err;
      }
      const delayMs = computeBackoffDelayMs({
        attempt,
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        random,
      });
      if (typeof onRetry === 'function') {
        await onRetry({ err, attempt, nextAttempt: attempt + 1, delayMs });
      }
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }
      await sleep(delayMs, { signal });
    }
  }
  throw new Error('RETRY_EXHAUSTED');
}
