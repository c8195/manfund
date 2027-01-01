import { createHash, createHmac } from 'node:crypto';
import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { isTransientError, retryWithBackoff } from '../platform/retry.mjs';
import { isPrivateOrReservedHost } from '../platform/safelink.mjs';
import { loadR2Config } from './r2-config.mjs';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const REQUEST_TIMEOUT_MS = 10_000;
const EXPLICIT_LOCAL_DEV_HOSTS = new Set(['127.0.0.1', 'localhost', 'floci', '[::1]', '::1']);

function isNonLocalRuntimeMode(env = {}) {
  const mode = String(env?.MANFUND_MODE ?? '').trim().toLowerCase();
  const mfEnv = String(env?.MANFUND_ENV ?? '').trim().toLowerCase();
  return mode === 'staging' || mode === 'live' || mfEnv === 'staging' || mfEnv === 'live';
}

function extractRawAuthorityHost(rawUrl) {
  const noScheme = String(rawUrl || '').trim().replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
  const authority = noScheme.split(/[/?#]/, 1)[0] || '';
  const withoutUserinfo = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
  if (withoutUserinfo.startsWith('[')) {
    const close = withoutUserinfo.indexOf(']');
    return (close === -1 ? withoutUserinfo : withoutUserinfo.slice(0, close + 1)).toLowerCase();
  }
  return withoutUserinfo.replace(/:\d+$/, '').replace(/\.+$/, '').toLowerCase();
}

/**
 * Validates the S3/R2 storage endpoint against SSRF and TLS rules (#81).
 * - In `staging`/`live` (`MANFUND_MODE`/`MANFUND_ENV`), requires `https:` and
 *   rejects ALL private/reserved/local hosts.
 * - In local/synthetic mode, allows ONLY explicit local dev hosts
 *   (`127.0.0.1`, `localhost`, `floci`, `[::1]`, `::1`), rejecting all other
 *   private/reserved/CGNAT/ULA/alternate-encoded IPs even over `https://`.
 */
export function validateObjectStorageEndpoint(rawEndpoint, env = {}) {
  const candidate = String(rawEndpoint ?? '').trim();
  if (!candidate) {
    throw new Error('INVALID_STORAGE_ENDPOINT');
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('INVALID_STORAGE_ENDPOINT');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('INVALID_STORAGE_ENDPOINT');
  }
  if (parsed.username || parsed.password) {
    throw new Error('INVALID_STORAGE_ENDPOINT');
  }

  const nonLocal = isNonLocalRuntimeMode(env);
  const rawHost = extractRawAuthorityHost(candidate);
  const parsedHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const isPrivate = isPrivateOrReservedHost(candidate) || isPrivateOrReservedHost(parsedHost);

  if (nonLocal) {
    if (parsed.protocol !== 'https:') {
      throw new Error('INSECURE_STORAGE_ENDPOINT');
    }
    if (isPrivate || parsedHost === 'floci' || rawHost === 'floci') {
      throw new Error('STORAGE_ENDPOINT_SSRF_BLOCKED');
    }
    return true;
  }

  const isExplicitLocal =
    EXPLICIT_LOCAL_DEV_HOSTS.has(rawHost) &&
    EXPLICIT_LOCAL_DEV_HOSTS.has(parsedHost);

  if (isPrivate && !isExplicitLocal) {
    throw new Error('STORAGE_ENDPOINT_SSRF_BLOCKED');
  }
  if (parsed.protocol !== 'https:' && !isExplicitLocal) {
    throw new Error('INSECURE_STORAGE_ENDPOINT');
  }
  return true;
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, ch =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatAmzDate(date) {
  const iso = date.toISOString().replace(/[-:]/g, '');
  const amzDate = `${iso.slice(0, 15)}Z`;
  const dateStamp = amzDate.slice(0, 8);
  return { amzDate, dateStamp };
}

function deriveSigningKey(secretAccessKey, dateStamp, region, service = 's3') {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function sanitizeKey(rawKey) {
  const key = String(rawKey ?? '').trim();
  if (!key || key.startsWith('/') || key.includes('..') || key.includes('\\') || /[\x00-\x1f\x7f]/.test(key)) {
    throw new Error('INVALID_OBJECT_KEY');
  }
  const segments = key.split('/');
  if (segments.some(seg => seg === '' || seg === '.' || seg === '..')) {
    throw new Error('INVALID_OBJECT_KEY');
  }
  return key;
}

function sanitizeBucket(rawBucket) {
  const bucket = String(rawBucket ?? '').trim();
  if (!bucket || bucket.includes('..') || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(bucket)) {
    throw new Error('INVALID_BUCKET_NAME');
  }
  return bucket;
}

function buildTargetUrl(config, bucket, key) {
  const cleanBucket = sanitizeBucket(bucket);
  const base = new URL(config.endpoint);
  const basePath = base.pathname.replace(/\/+$/, '');
  const encodedKey = key.split('/').map(encodeRfc3986).join('/');

  if (config.forcePathStyle) {
    const pathname = `${basePath}/${encodeRfc3986(cleanBucket)}/${encodedKey}`;
    return new URL(`${base.origin}${pathname}`);
  }
  const virtualOrigin = `${base.protocol}//${encodeRfc3986(cleanBucket)}.${base.host}`;
  const pathname = `${basePath}/${encodedKey}`;
  return new URL(`${virtualOrigin}${pathname}`);
}

function signHeadersRequest({
  method,
  url,
  config,
  payloadHash,
  contentType,
  now = new Date(),
}) {
  const { amzDate, dateStamp } = formatAmzDate(now);
  const region = config.region || 'us-east-1';
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const headerMap = new Map([
    ['host', url.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ]);
  if (contentType) {
    headerMap.set('content-type', contentType);
  }

  const sortedNames = [...headerMap.keys()].sort();
  const canonicalHeaders = sortedNames.map(k => `${k}:${headerMap.get(k)}\n`).join('');
  const signedHeaders = sortedNames.join(';');
  const canonicalUri = url.pathname || '/';
  const canonicalQuery = '';

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = deriveSigningKey(config.secretAccessKey, dateStamp, region, 's3');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders = {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    authorization,
  };
  if (contentType) {
    outHeaders['content-type'] = contentType;
  }
  return outHeaders;
}

export function createObjectStorageAdapter({
  config,
  env = {},
  fetchImpl = globalThis.fetch,
  fallbackStore = null,
  clock = () => new Date(),
  retry = {},
  circuitBreaker = {},
} = {}) {
  const resolved = config ?? loadR2Config(env);

  if (!resolved || !resolved.enabled) {
    return {
      enabled: false,
      mode: 'pg-fallback',
      async putObject({ bucketKind, key, body, contentType = 'application/octet-stream', sha256 } = {}) {
        const cleanKey = sanitizeKey(key);
        if (bucketKind !== 'quarantine' && bucketKind !== 'derivatives') {
          throw new Error('INVALID_BUCKET_KIND');
        }
        const buf = Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(body ?? '');
        const actualSha = sha256Hex(buf);
        if (sha256 && sha256 !== actualSha) {
          throw new Error('OBJECT_SHA256_MISMATCH');
        }
        if (fallbackStore instanceof Map) {
          fallbackStore.set(`${bucketKind}:${cleanKey}`, {
            bytes: buf,
            contentType,
            sha256: actualSha,
          });
          return { stored: true, mode: 'pg-fallback', bucketKind, key: cleanKey, sha256: actualSha };
        }
        return { stored: false, mode: 'pg-fallback', bucketKind, key: cleanKey, sha256: actualSha };
      },
      async getObject({ bucketKind, key } = {}) {
        const cleanKey = sanitizeKey(key);
        if (bucketKind !== 'quarantine' && bucketKind !== 'derivatives') {
          throw new Error('INVALID_BUCKET_KIND');
        }
        if (fallbackStore instanceof Map) {
          const entry = fallbackStore.get(`${bucketKind}:${cleanKey}`);
          return entry ? Buffer.from(entry.bytes) : null;
        }
        return null;
      },
      async deleteObject({ bucketKind, key } = {}) {
        const cleanKey = sanitizeKey(key);
        if (bucketKind !== 'quarantine' && bucketKind !== 'derivatives') {
          throw new Error('INVALID_BUCKET_KIND');
        }
        if (fallbackStore instanceof Map) {
          const deleted = fallbackStore.delete(`${bucketKind}:${cleanKey}`);
          return { deleted, mode: 'pg-fallback', bucketKind, key: cleanKey };
        }
        return { deleted: false, mode: 'pg-fallback', bucketKind, key: cleanKey };
      },
      createPresignedGetUrl() {
        throw new Error('OBJECT_STORAGE_DISABLED');
      },
    };
  }

  if (resolved.quarantineBucket === resolved.derivativesBucket) {
    throw new Error('SEPARATE_BUCKETS_REQUIRED');
  }
  const rawEnvEndpoint = !config
    ? String(env?.S3_ENDPOINT ?? env?.FLOCI_ENDPOINT ?? env?.R2_ENDPOINT ?? '').trim()
    : '';
  if (rawEnvEndpoint) {
    validateObjectStorageEndpoint(rawEnvEndpoint, env);
  }
  validateObjectStorageEndpoint(resolved.endpoint, env);

  if (typeof fetchImpl !== 'function') {
    throw new Error('FETCH_IMPL_REQUIRED');
  }

  const resolveBucket = bucketKind => {
    if (bucketKind === 'quarantine') return resolved.quarantineBucket;
    if (bucketKind === 'derivatives') return resolved.derivativesBucket;
    throw new Error('INVALID_BUCKET_KIND');
  };

  const breaker = circuitBreaker === false
    ? null
    : (circuitBreaker instanceof CircuitBreaker
      ? circuitBreaker
      : new CircuitBreaker({
        name: 'object-storage',
        timeoutMs: REQUEST_TIMEOUT_MS + 1000,
        failureThreshold: 5,
        volumeThreshold: 5,
        resetTimeoutMs: 15_000,
        isFailure: isTransientError,
        ...(circuitBreaker && typeof circuitBreaker === 'object' ? circuitBreaker : {}),
      }));

  const retryOpts = retry === false
    ? null
    : {
      maxAttempts: 3,
      baseDelayMs: 50,
      maxDelayMs: 500,
      shouldRetry: isTransientError,
      ...(retry && typeof retry === 'object' ? retry : {}),
    };

  async function executeStorageCall(fn) {
    const runWithRetry = () => (retryOpts ? retryWithBackoff(fn, retryOpts) : fn());
    return breaker ? await breaker.execute(runWithRetry) : await runWithRetry();
  }

  function makeStorageHttpError(op, status) {
    const err = new Error(`OBJECT_STORAGE_${op}_FAILED_${status}`);
    err.status = status;
    err.transient = status === 429 || (status >= 500 && status < 600);
    return err;
  }

  return {
    enabled: true,
    mode: resolved.mode ?? 's3',
    config: resolved,
    breaker,

    async putObject({ bucketKind, key, body, contentType = 'application/octet-stream', sha256 } = {}) {
      const bucket = resolveBucket(bucketKind);
      const cleanKey = sanitizeKey(key);
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
      const actualSha = sha256Hex(buf);
      if (sha256 && sha256 !== actualSha) {
        throw new Error('OBJECT_SHA256_MISMATCH');
      }

      const url = buildTargetUrl(resolved, bucket, cleanKey);
      await executeStorageCall(async () => {
        const headers = signHeadersRequest({
          method: 'PUT',
          url,
          config: resolved,
          payloadHash: actualSha,
          contentType,
          now: clock(),
        });

        const res = await fetchImpl(url.toString(), {
          method: 'PUT',
          headers,
          body: buf,
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw makeStorageHttpError('PUT', res.status);
        }
      });
      return { stored: true, bucket, key: cleanKey, sha256: actualSha };
    },

    async getObject({ bucketKind, key } = {}) {
      const bucket = resolveBucket(bucketKind);
      const cleanKey = sanitizeKey(key);
      const url = buildTargetUrl(resolved, bucket, cleanKey);
      return await executeStorageCall(async () => {
        const headers = signHeadersRequest({
          method: 'GET',
          url,
          config: resolved,
          payloadHash: EMPTY_SHA256,
          now: clock(),
        });

        const res = await fetchImpl(url.toString(), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 404) {
          return null;
        }
        if (!res.ok) {
          throw makeStorageHttpError('GET', res.status);
        }
        const arr = await res.arrayBuffer();
        return Buffer.from(arr);
      });
    },

    async deleteObject({ bucketKind, key } = {}) {
      const bucket = resolveBucket(bucketKind);
      const cleanKey = sanitizeKey(key);
      const url = buildTargetUrl(resolved, bucket, cleanKey);
      return await executeStorageCall(async () => {
        const headers = signHeadersRequest({
          method: 'DELETE',
          url,
          config: resolved,
          payloadHash: EMPTY_SHA256,
          now: clock(),
        });

        const res = await fetchImpl(url.toString(), {
          method: 'DELETE',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 404) {
          return { deleted: false, bucket, key: cleanKey };
        }
        if (!res.ok) {
          throw makeStorageHttpError('DELETE', res.status);
        }
        return { deleted: true, bucket, key: cleanKey };
      });
    },

    createPresignedGetUrl({ bucketKind, key, expiresInSeconds = resolved.downloadTtlSeconds } = {}) {
      const bucket = resolveBucket(bucketKind);
      const cleanKey = sanitizeKey(key);
      const ttl = Number(expiresInSeconds);
      if (!Number.isInteger(ttl) || ttl < 30 || ttl > resolved.downloadTtlSeconds) {
        throw new Error('INVALID_PRESIGN_TTL');
      }

      const url = buildTargetUrl(resolved, bucket, cleanKey);
      const { amzDate, dateStamp } = formatAmzDate(clock());
      const region = resolved.region || 'us-east-1';
      const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

      const queryEntries = [
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${resolved.accessKeyId}/${credentialScope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(ttl)],
        ['X-Amz-SignedHeaders', 'host'],
      ];
      queryEntries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const canonicalQuery = queryEntries
        .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
        .join('&');

      const canonicalRequest = [
        'GET',
        url.pathname || '/',
        canonicalQuery,
        `host:${url.host}\n`,
        'host',
        'UNSIGNED-PAYLOAD',
      ].join('\n');

      const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
      ].join('\n');

      const signingKey = deriveSigningKey(resolved.secretAccessKey, dateStamp, region, 's3');
      const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

      return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
    },
  };
}

export const VAULT_HEALTH_PROBE_KEY = '_probe/vault-health';
export const VAULT_HEALTH_PROBE_CONTENT = 'manfund-vault-private-probe-v1';

/**
 * Verifies private Vault object storage readiness (Finding #04).
 * Separately reports:
 *   - `reachable`: whether storage answered without timeout / network / 5xx error
 *   - `contentMatched`: whether the known probe fixture exists AND matches expected bytes
 *   - `privateBoundaryVerified`: whether separate quarantine/derivatives buckets and any
 *     adapter-level private-policy check pass
 *   - `ready`: true ONLY when reachable, non-null fixture matches, AND private boundary passes
 */
export async function probeVaultStorage(
  objectStorage,
  {
    key = VAULT_HEALTH_PROBE_KEY,
    expectedContent = VAULT_HEALTH_PROBE_CONTENT,
    timeoutMs = 5_000,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  if (!objectStorage || objectStorage.enabled !== true || typeof objectStorage.getObject !== 'function') {
    return {
      reachable: false,
      ready: false,
      contentMatched: false,
      privateBoundaryVerified: false,
      reason: 'STORAGE_NOT_CONFIGURED',
      bucketKind: 'quarantine',
      key,
    };
  }

  const expectedBuf = Buffer.isBuffer(expectedContent)
    ? expectedContent
    : Buffer.from(String(expectedContent), 'utf8');

  let obj = null;
  let timer;
  try {
    obj = await Promise.race([
      objectStorage.getObject({ bucketKind: 'quarantine', key }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error('STORAGE_PROBE_TIMEOUT');
          err.code = 'ETIMEDOUT';
          reject(err);
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } catch (err) {
    const isTimeout =
      err?.name === 'TimeoutError' ||
      err?.name === 'AbortError' ||
      err?.code === 'ETIMEDOUT' ||
      err?.message === 'STORAGE_PROBE_TIMEOUT';
    return {
      reachable: false,
      ready: false,
      contentMatched: false,
      privateBoundaryVerified: false,
      reason: isTimeout ? 'STORAGE_TIMEOUT' : 'STORAGE_UNREACHABLE',
      bucketKind: 'quarantine',
      key,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (obj === null || obj === undefined) {
    return {
      reachable: true,
      ready: false,
      contentMatched: false,
      privateBoundaryVerified: false,
      reason: 'PROBE_OBJECT_MISSING',
      bucketKind: 'quarantine',
      key,
    };
  }

  const actualBuf = Buffer.isBuffer(obj) ? obj : Buffer.from(obj);
  const contentMatched =
    actualBuf.byteLength === expectedBuf.byteLength &&
    sha256Hex(actualBuf) === sha256Hex(expectedBuf);
  if (!contentMatched) {
    return {
      reachable: true,
      ready: false,
      contentMatched: false,
      privateBoundaryVerified: false,
      reason: 'PROBE_CONTENT_MISMATCH',
      bucketKind: 'quarantine',
      key,
    };
  }

  // Independent private boundary check:
  // 1. Quarantine and derivatives buckets must be distinct if config is exposed.
  let privateBoundaryVerified = true;
  const cfg = objectStorage.config;
  if (cfg && cfg.quarantineBucket && cfg.derivativesBucket && cfg.quarantineBucket === cfg.derivativesBucket) {
    return {
      reachable: true,
      ready: false,
      contentMatched: true,
      privateBoundaryVerified: false,
      reason: 'PRIVATE_BOUNDARY_SHARED_BUCKET',
      bucketKind: 'quarantine',
      key,
    };
  }
  // 2. If adapter provides an explicit policy check hook, enforce it.
  let boundaryFailureReason = 'PRIVATE_BOUNDARY_EXPOSED';
  if (typeof objectStorage.checkPrivateBoundary === 'function') {
    try {
      const policyOk = await objectStorage.checkPrivateBoundary({ bucketKind: 'quarantine', key });
      privateBoundaryVerified = Boolean(policyOk === true || policyOk?.ok === true);
    } catch {
      privateBoundaryVerified = false;
      boundaryFailureReason = 'PRIVATE_BOUNDARY_CHECK_FAILED';
    }
  } else if (cfg && cfg.endpoint && cfg.quarantineBucket && typeof fetchImpl === 'function') {
    // 3. Unsigned GET against the probe URL must explicitly deny anonymous read (401/403).
    //    200/206/304/3xx indicate exposed or redirected access; errors/timeouts are unverified.
    try {
      const unsignedUrl = buildTargetUrl(cfg, cfg.quarantineBucket, sanitizeKey(key));
      const res = await fetchImpl(unsignedUrl.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(timeoutMs, 3_000)),
      });
      await res.body?.cancel?.().catch(() => {});
      if (res.status === 401 || res.status === 403) {
        privateBoundaryVerified = true;
      } else if (res.status === 200 || res.status === 206 || res.status === 304 || (res.status >= 300 && res.status < 400)) {
        privateBoundaryVerified = false;
        boundaryFailureReason = 'PRIVATE_BOUNDARY_EXPOSED';
      } else {
        privateBoundaryVerified = false;
        boundaryFailureReason = 'PRIVATE_BOUNDARY_CHECK_FAILED';
      }
    } catch {
      // Redirect errors, timeouts, or network errors do NOT prove the bucket is private.
      privateBoundaryVerified = false;
      boundaryFailureReason = 'PRIVATE_BOUNDARY_CHECK_FAILED';
    }
  }

  if (!privateBoundaryVerified) {
    return {
      reachable: true,
      ready: false,
      contentMatched: true,
      privateBoundaryVerified: false,
      reason: boundaryFailureReason,
      bucketKind: 'quarantine',
      key,
    };
  }

  return {
    reachable: true,
    ready: true,
    contentMatched: true,
    privateBoundaryVerified: true,
    reason: 'OK',
    bucketKind: 'quarantine',
    key,
  };
}
