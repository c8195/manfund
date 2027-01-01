export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TEST_PASS_TOKEN = 'TEST_PASS_TOKEN';
export const TEST_FAIL_TOKEN = 'TEST_FAIL_TOKEN';

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MIN_FILL_MS = 1_500;
const DEFAULT_MAX_AGE_MS = 3_600_000;

function isNonLocalRuntimeMode(env = {}) {
  const mode = String(env?.MANFUND_MODE ?? '').trim().toLowerCase();
  const mfEnv = String(env?.MANFUND_ENV ?? '').trim().toLowerCase();
  return mode === 'staging' || mode === 'live' || mfEnv === 'staging' || mfEnv === 'live';
}

/**
 * Verifies a Cloudflare Turnstile token (#115).
 * - In local/test mode (`MANFUND_MODE`/`MANFUND_ENV` not `staging`/`live`),
 *   provides a deterministic test double for `TEST_PASS_TOKEN` / `TEST_FAIL_TOKEN`.
 * - In `staging`/`live`, fails closed on missing token or secret and always
 *   verifies against `siteverify` with `redirect: 'error'` and `AbortSignal.timeout(5000)`.
 */
export async function verifyTurnstileToken({
  token,
  remoteIp,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const nonLocal = isNonLocalRuntimeMode(env);
  const modeLabel = nonLocal ? 'live' : 'local';
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  if (!cleanToken) {
    return {
      ok: false,
      mode: nonLocal ? modeLabel : 'test-double',
      reason: 'TURNSTILE_TOKEN_MISSING',
      errorCodes: ['missing-input-response'],
    };
  }

  if (!nonLocal) {
    if (cleanToken === TEST_PASS_TOKEN) {
      return {
        ok: true,
        mode: 'test-double',
        reason: 'TEST_DOUBLE_PASS',
        errorCodes: [],
      };
    }
    if (cleanToken === TEST_FAIL_TOKEN) {
      return {
        ok: false,
        mode: 'test-double',
        reason: 'TEST_DOUBLE_FAIL',
        errorCodes: ['invalid-input-response'],
      };
    }
  }

  const secret = String(env?.TURNSTILE_SECRET_KEY ?? '').trim();
  if (!secret) {
    return {
      ok: false,
      mode: nonLocal ? modeLabel : 'test-double',
      reason: nonLocal ? 'TURNSTILE_SECRET_MISSING' : 'TURNSTILE_TOKEN_REJECTED',
      errorCodes: [nonLocal ? 'missing-input-secret' : 'invalid-input-response'],
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      mode: modeLabel,
      reason: 'TURNSTILE_FETCH_UNAVAILABLE',
      errorCodes: ['internal-error'],
    };
  }

  const params = new URLSearchParams({
    secret,
    response: cleanToken,
  });
  if (remoteIp && String(remoteIp).trim()) {
    params.set('remoteip', String(remoteIp).trim());
  }

  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res || !res.ok) {
      return {
        ok: false,
        mode: modeLabel,
        reason: 'TURNSTILE_HTTP_ERROR',
        status: res?.status ?? 0,
        errorCodes: ['http-error'],
      };
    }
    const data = await res.json();
    if (data && data.success === true) {
      return {
        ok: true,
        mode: modeLabel,
        reason: 'TURNSTILE_VERIFIED',
        hostname: data.hostname ?? null,
        challengeTs: data.challenge_ts ?? null,
        action: data.action ?? null,
        errorCodes: [],
      };
    }
    return {
      ok: false,
      mode: modeLabel,
      reason: 'TURNSTILE_VERIFICATION_FAILED',
      errorCodes: Array.isArray(data?.['error-codes']) ? data['error-codes'] : ['verification-failed'],
    };
  } catch (err) {
    return {
      ok: false,
      mode: modeLabel,
      reason: 'TURNSTILE_REQUEST_ERROR',
      errorCodes: [err?.name === 'TimeoutError' ? 'timeout' : 'network-error'],
    };
  }
}

/**
 * Evaluates honeypot field & form fill-timing bot heuristics (#115).
 */
export function evaluateBotHeuristics({
  honeypotValue,
  formRenderedAtMs,
  submittedAtMs = Date.now(),
  minFillMs = DEFAULT_MIN_FILL_MS,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
} = {}) {
  const reasons = [];

  if (honeypotValue !== undefined && honeypotValue !== null && String(honeypotValue).trim() !== '') {
    reasons.push('HONEYPOT_TRIGGERED');
  }

  const renderedProvided = formRenderedAtMs !== undefined && formRenderedAtMs !== null && String(formRenderedAtMs).trim() !== '';
  const submittedProvided = submittedAtMs !== undefined && submittedAtMs !== null && String(submittedAtMs).trim() !== '';
  const rendered = renderedProvided ? Number(formRenderedAtMs) : Number.NaN;
  const submitted = submittedProvided ? Number(submittedAtMs) : Number.NaN;
  let elapsedMs = null;

  if (!Number.isFinite(rendered) || !Number.isFinite(submitted) || rendered <= 0 || submitted <= 0) {
    reasons.push('INVALID_FORM_TIMING');
  } else {
    elapsedMs = submitted - rendered;
    if (elapsedMs < 0) {
      reasons.push('NEGATIVE_ELAPSED_TIME');
    } else if (elapsedMs < minFillMs) {
      reasons.push('SUBMITTED_TOO_FAST');
    }
    if (elapsedMs > maxAgeMs) {
      reasons.push('FORM_EXPIRED');
    }
  }

  return {
    ok: reasons.length === 0,
    suspectedBot: reasons.length > 0,
    reasons,
    elapsedMs,
  };
}
