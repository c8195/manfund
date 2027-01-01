import net from 'node:net';
import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { retryWithBackoff } from '../platform/retry.mjs';
import { isReleaseServiceMode, resolveServiceHostPort } from '../platform/service-discovery.mjs';

const DEFAULT_CHUNK_SIZE = 16 * 1024;
const MAX_SCAN_BYTES = 25 * 1024 * 1024;
const MAX_REPLY_BYTES = 16 * 1024;

export function hasClamdEnvConfig(env = process.env) {
  return Boolean(
    String(
      env?.CLAMD_URL ||
      env?.CLAMD_HOST ||
      env?.CLAMD_PORT ||
      '',
    ).trim(),
  );
}

export function resolveClamdTimeoutMs(env = process.env, fallback = 5000) {
  const raw = String(env?.CLAMD_TIMEOUT_MS ?? '').trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 100 || parsed > 60_000) {
    return fallback;
  }
  return Math.trunc(parsed);
}

/**
 * Zero-dependency ClamAV clamd TCP client using the official zINSTREAM protocol (R19).
 * Talks to an isolated clamd daemon (no GPL code linked).
 * ALWAYS fails closed to PENDING_SCAN on timeout, outage, or unexpected response.
 */
export function scanBufferWithClamd(bytes, {
  host = '127.0.0.1',
  port = 3310,
  timeoutMs = 5000,
  chunkSize = DEFAULT_CHUNK_SIZE,
} = {}) {
  if (!Buffer.isBuffer(bytes)) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'INVALID_BUFFER' });
  }
  if (bytes.length > MAX_SCAN_BYTES) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'SIZE_LIMIT' });
  }
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'INVALID_PORT' });
  }
  const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : 5000;

  return new Promise(resolve => {
    let settled = false;
    let replySize = 0;
    const chunks = [];
    const socket = net.createConnection({ host, port: parsedPort });
    const deadlineTimer = setTimeout(
      () => finish({ verdict: 'PENDING_SCAN', reason: 'TIMEOUT' }),
      effectiveTimeoutMs,
    );
    deadlineTimer.unref?.();

    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(effectiveTimeoutMs);

    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
        const len = Buffer.alloc(4);
        len.writeUInt32BE(slice.length, 0);
        socket.write(len);
        socket.write(slice);
      }
      socket.write(Buffer.alloc(4));
    });

    socket.on('data', chunk => {
      replySize += chunk.length;
      if (replySize > MAX_REPLY_BYTES) {
        finish({ verdict: 'PENDING_SCAN', reason: 'UNEXPECTED_REPLY' });
        return;
      }
      chunks.push(chunk);
    });

    socket.on('end', () => {
      const reply = Buffer.concat(chunks).toString('utf8').replaceAll('\0', '').trim();
      if (reply === 'stream: OK') {
        finish({ verdict: 'CLEAN', reply });
        return;
      }
      const match = /^stream: (.+) FOUND$/.exec(reply);
      if (match) {
        finish({ verdict: 'INFECTED', signature: match[1], reply });
        return;
      }
      finish({ verdict: 'PENDING_SCAN', reason: 'UNEXPECTED_REPLY', reply });
    });

    socket.on('timeout', () => finish({ verdict: 'PENDING_SCAN', reason: 'TIMEOUT' }));
    socket.on('error', () => finish({ verdict: 'PENDING_SCAN', reason: 'UNREACHABLE' }));
  });
}

/**
 * Scans bytes using the configured isolated clamd TCP service (`CLAMD_URL` or `CLAMD_HOST`/`CLAMD_PORT`).
 * - In release profiles (`staging`, `pilot`, `production`, `live`, `prod`), unconfigured clamd ALWAYS
 *   fails closed to `PENDING_SCAN` (`SCANNER_NOT_CONFIGURED`) without probing loopback or spawning Docker.
 * - In local/test profiles without `CLAMD_*` env vars, falls back to isolated loopback `127.0.0.1:3310`
 *   when `allowDefaultLoopback` is true; if unreachable, fails closed to `PENDING_SCAN`.
 */
export function scanWithConfiguredClamd(bytes, {
  env = process.env,
  timeoutMs,
  allowDefaultLoopback = !isReleaseServiceMode(env),
} = {}) {
  if (!Buffer.isBuffer(bytes)) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'INVALID_BUFFER' });
  }
  const configured = hasClamdEnvConfig(env);
  if (!configured && !allowDefaultLoopback) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'SCANNER_NOT_CONFIGURED' });
  }
  let endpoint;
  try {
    endpoint = configured
      ? resolveServiceHostPort('clamd', { env })
      : { host: '127.0.0.1', port: 3310 };
  } catch (err) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: err?.message || 'INVALID_CLAMD_CONFIG' });
  }
  return scanBufferWithClamd(bytes, {
    host: endpoint.host,
    port: endpoint.port,
    timeoutMs: timeoutMs ?? resolveClamdTimeoutMs(env),
  });
}

/**
 * Wraps `scanBufferWithClamd` with bounded exponential-backoff retry and a CircuitBreaker.
 * ALWAYS fails closed to `'PENDING_SCAN'` (or `'UNAVAILABLE'` via `scanVerdict`) on any fault.
 */
export function createClamdScanner({
  host,
  port,
  timeoutMs = 5000,
  chunkSize = DEFAULT_CHUNK_SIZE,
  env = null,
  retry = {},
  circuitBreaker = {},
  scanFn = scanBufferWithClamd,
} = {}) {
  let defaultHost = host ?? '127.0.0.1';
  let defaultPort = port ?? 3310;
  if (env && (host === undefined || port === undefined)) {
    const endpoint = resolveServiceHostPort('clamd', { env });
    if (host === undefined) defaultHost = endpoint.host;
    if (port === undefined) defaultPort = endpoint.port;
  }

  const retryOpts = retry === false
    ? null
    : {
      maxAttempts: 2,
      baseDelayMs: 50,
      maxDelayMs: 300,
      ...(retry && typeof retry === 'object' ? retry : {}),
    };

  const effectiveAttemptTimeoutMs = Math.max(Number(timeoutMs) || 5000, 100);
  const retryAttempts = retryOpts ? Math.max(1, Math.trunc(Number(retryOpts.maxAttempts ?? 2))) : 1;
  const retryDelayBudgetMs = retryOpts
    ? Math.max(Number(retryOpts.maxDelayMs ?? 300), 0) * Math.max(0, retryAttempts - 1)
    : 0;
  const defaultBreakerTimeoutMs = Math.max(
    effectiveAttemptTimeoutMs * retryAttempts + retryDelayBudgetMs + 1_000,
    7_000,
  );

  const breaker = circuitBreaker === false
    ? null
    : (circuitBreaker instanceof CircuitBreaker
      ? circuitBreaker
      : new CircuitBreaker({
        name: 'clamd',
        timeoutMs: defaultBreakerTimeoutMs,
        failureThreshold: 3,
        volumeThreshold: 3,
        resetTimeoutMs: 15_000,
        ...(circuitBreaker && typeof circuitBreaker === 'object' ? circuitBreaker : {}),
      }));

  async function scan(bytes, overrideOpts = {}) {
    if (!Buffer.isBuffer(bytes)) {
      return { verdict: 'PENDING_SCAN', reason: 'INVALID_BUFFER' };
    }
    if (bytes.length > MAX_SCAN_BYTES) {
      return { verdict: 'PENDING_SCAN', reason: 'SIZE_LIMIT' };
    }
    const targetHost = overrideOpts.host ?? defaultHost;
    const targetPort = Number(overrideOpts.port ?? defaultPort);
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      return { verdict: 'PENDING_SCAN', reason: 'INVALID_PORT' };
    }
    const targetTimeoutMs = overrideOpts.timeoutMs ?? timeoutMs;
    const targetChunkSize = overrideOpts.chunkSize ?? chunkSize;

    const runAttempt = async () => {
      const res = await scanFn(bytes, {
        host: targetHost,
        port: targetPort,
        timeoutMs: targetTimeoutMs,
        chunkSize: targetChunkSize,
      });
      if (res && (res.verdict === 'CLEAN' || res.verdict === 'INFECTED')) {
        return res;
      }
      const err = new Error(res?.reason || 'CLAMD_UNAVAILABLE');
      err.code = res?.reason || 'CLAMD_UNAVAILABLE';
      err.transient = true;
      err.scanResult = res;
      throw err;
    };

    const executeWithRetry = () =>
      retryOpts
        ? retryWithBackoff(runAttempt, retryOpts)
        : runAttempt();

    try {
      return breaker ? await breaker.execute(executeWithRetry) : await executeWithRetry();
    } catch (err) {
      return {
        verdict: 'PENDING_SCAN',
        reason: err?.code || 'CLAMD_UNAVAILABLE',
        circuitState: breaker?.state ?? 'CLOSED',
      };
    }
  }

  async function scanVerdict(bytes, overrideOpts = {}) {
    const res = await scan(bytes, overrideOpts);
    if (res.verdict === 'CLEAN') return 'CLEAN';
    if (res.verdict === 'INFECTED') return 'INFECTED';
    return 'UNAVAILABLE';
  }

  return {
    breaker,
    scan,
    scanVerdict,
    getStats() {
      return breaker ? breaker.getStats() : null;
    },
  };
}
