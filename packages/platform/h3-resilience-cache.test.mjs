import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';

import {
  RespParser,
  StripedLruCache,
  createRespClient,
  createValkeyCacheClient,
  encodeRespCommand,
} from './cache-valkey.mjs';
import {
  CircuitBreaker,
  CircuitBreakerOpenError,
  CircuitBreakerTimeoutError,
  createCircuitBreaker,
} from './circuit-breaker.mjs';
import {
  createDbPoolRouter,
  isSafeReadReplicaRoute,
  resolvePgConnectionConfig,
} from './db-pools.mjs';
import {
  computeBackoffDelayMs,
  isTransientError,
  retryWithBackoff,
} from './retry.mjs';
import {
  resolveServiceHostPort,
  resolveServiceUrl,
} from './service-discovery.mjs';

function encodeRespValue(val) {
  if (val === null || val === undefined) return Buffer.from('$-1\r\n', 'ascii');
  if (val instanceof Error) return Buffer.from(`-ERR ${val.message}\r\n`, 'utf8');
  if (typeof val === 'number') return Buffer.from(`:${Math.trunc(val)}\r\n`, 'ascii');
  if (typeof val === 'boolean') return Buffer.from(`:${val ? 1 : 0}\r\n`, 'ascii');
  if (Array.isArray(val)) {
    return Buffer.concat([
      Buffer.from(`*${val.length}\r\n`, 'ascii'),
      ...val.map(encodeRespValue),
    ]);
  }
  const buf = Buffer.isBuffer(val) ? val : Buffer.from(String(val), 'utf8');
  return Buffer.concat([
    Buffer.from(`$${buf.length}\r\n`, 'ascii'),
    buf,
    Buffer.from('\r\n', 'ascii'),
  ]);
}

function parseRespArrays(buffer) {
  const commands = [];
  let offset = 0;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0x2a) break; // '*'
    const nl = buffer.indexOf('\r\n', offset, 'ascii');
    if (nl === -1) break;
    const argc = Number.parseInt(buffer.toString('ascii', offset + 1, nl), 10);
    let cursor = nl + 2;
    const args = [];
    let complete = true;
    for (let i = 0; i < argc; i += 1) {
      if (cursor >= buffer.length || buffer[cursor] !== 0x24) {
        complete = false;
        break;
      }
      const lenNl = buffer.indexOf('\r\n', cursor, 'ascii');
      if (lenNl === -1) {
        complete = false;
        break;
      }
      const byteLen = Number.parseInt(buffer.toString('ascii', cursor + 1, lenNl), 10);
      const valStart = lenNl + 2;
      const valEnd = valStart + byteLen;
      if (buffer.length < valEnd + 2) {
        complete = false;
        break;
      }
      args.push(buffer.subarray(valStart, valEnd).toString('utf8'));
      cursor = valEnd + 2;
    }
    if (!complete) break;
    commands.push(args);
    offset = cursor;
  }
  return { commands, remaining: buffer.subarray(offset) };
}

async function startMockRespServer({
  requirePassword = null,
  dropOnCommand = null,
  hangOnCommand = null,
} = {}) {
  const kv = new Map();
  const sets = new Map();
  const zsets = new Map();
  const pubsubChannels = new Map();
  const sockets = new Set();
  const recordedCommands = [];

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let rx = Buffer.alloc(0);
    let authed = !requirePassword;
    let selectedDb = 0;
    const subscribedTo = new Set();

    socket.on('close', () => {
      sockets.delete(socket);
      for (const ch of subscribedTo) {
        pubsubChannels.get(ch)?.delete(socket);
      }
    });

    socket.on('data', (chunk) => {
      rx = Buffer.concat([rx, chunk]);
      const parsed = parseRespArrays(rx);
      rx = parsed.remaining;

      for (const args of parsed.commands) {
        const cmd = String(args[0] || '').toUpperCase();
        recordedCommands.push({ cmd, args, db: selectedDb });

        if (dropOnCommand && cmd === dropOnCommand) {
          socket.destroy();
          return;
        }
        if (hangOnCommand && cmd === hangOnCommand) {
          return;
        }

        if (cmd === 'AUTH') {
          const pass = args.length >= 3 ? args[2] : args[1];
          if (requirePassword && pass !== requirePassword) {
            socket.write(Buffer.from('-WRONGPASS invalid credentials\r\n', 'ascii'));
          } else {
            authed = true;
            socket.write(Buffer.from('+OK\r\n', 'ascii'));
          }
          continue;
        }

        if (!authed) {
          socket.write(Buffer.from('-NOAUTH Authentication required\r\n', 'ascii'));
          continue;
        }

        if (cmd === 'SELECT') {
          selectedDb = Number(args[1] || 0);
          socket.write(Buffer.from('+OK\r\n', 'ascii'));
          continue;
        }

        if (cmd === 'PING') {
          socket.write(args[1] ? encodeRespValue(args[1]) : Buffer.from('+PONG\r\n', 'ascii'));
          continue;
        }

        if (cmd === 'GET') {
          const entry = kv.get(args[1]);
          if (!entry || (entry.expiresAt !== null && Date.now() >= entry.expiresAt)) {
            kv.delete(args[1]);
            socket.write(encodeRespValue(null));
          } else {
            socket.write(encodeRespValue(entry.value));
          }
          continue;
        }

        if (cmd === 'SET') {
          const key = args[1];
          const val = args[2];
          let nx = false;
          let px = null;
          for (let i = 3; i < args.length; i += 1) {
            const flag = String(args[i]).toUpperCase();
            if (flag === 'NX') nx = true;
            if (flag === 'PX') {
              px = Number(args[i + 1]);
              i += 1;
            }
          }
          const existing = kv.get(key);
          const alive = existing && (existing.expiresAt === null || Date.now() < existing.expiresAt);
          if (nx && alive) {
            socket.write(encodeRespValue(null));
          } else {
            kv.set(key, { value: val, expiresAt: px ? Date.now() + px : null });
            socket.write(Buffer.from('+OK\r\n', 'ascii'));
          }
          continue;
        }

        if (cmd === 'DEL') {
          let removed = 0;
          for (const key of args.slice(1)) {
            if (kv.delete(key) || sets.delete(key) || zsets.delete(key)) removed += 1;
          }
          socket.write(encodeRespValue(removed));
          continue;
        }

        if (cmd === 'SADD') {
          let s = sets.get(args[1]);
          if (!s) {
            s = new Set();
            sets.set(args[1], s);
          }
          let added = 0;
          for (const m of args.slice(2)) {
            if (!s.has(m)) {
              s.add(m);
              added += 1;
            }
          }
          socket.write(encodeRespValue(added));
          continue;
        }

        if (cmd === 'SMEMBERS') {
          const s = sets.get(args[1]);
          socket.write(encodeRespValue(s ? [...s] : []));
          continue;
        }

        if (cmd === 'PEXPIRE') {
          socket.write(encodeRespValue(1));
          continue;
        }

        if (cmd === 'EVAL') {
          const script = args[1];
          const numKeys = Number(args[2]);
          const keys = args.slice(3, 3 + numKeys);
          const argv = args.slice(3 + numKeys);

          if (script.includes('manfund:lease_release')) {
            const entry = kv.get(keys[0]);
            if (entry && entry.value === argv[0]) {
              kv.delete(keys[0]);
              socket.write(encodeRespValue(1));
            } else {
              socket.write(encodeRespValue(0));
            }
            continue;
          }
          if (script.includes('manfund:lease_renew')) {
            const entry = kv.get(keys[0]);
            if (entry && entry.value === argv[0]) {
              entry.expiresAt = Date.now() + Number(argv[1]);
              socket.write(encodeRespValue(1));
            } else {
              socket.write(encodeRespValue(0));
            }
            continue;
          }
          if (script.includes('manfund:tenant_quota')) {
            const key = keys[0];
            const inc = Number(argv[0]);
            const lim = Number(argv[1]);
            const ttlSec = Number(argv[2]);
            const cur = Number(kv.get(key)?.value || 0);
            if (cur + inc > lim) {
              socket.write(encodeRespValue([0, cur, ttlSec]));
            } else {
              const nxt = cur + inc;
              kv.set(key, { value: String(nxt), expiresAt: Date.now() + ttlSec * 1000 });
              socket.write(encodeRespValue([1, nxt, ttlSec]));
            }
            continue;
          }
          if (script.includes('manfund:sliding_window')) {
            const key = keys[0];
            const nowMs = Number(argv[0]);
            const winMs = Number(argv[1]);
            const lim = Number(argv[2]);
            const member = argv[3];
            const cutoff = nowMs - winMs;
            const list = (zsets.get(key) || []).filter(item => item.score > cutoff);
            if (list.length >= lim) {
              zsets.set(key, list);
              const retry = Math.max(1, Math.ceil((list[0].score + winMs - nowMs) / 1000));
              socket.write(encodeRespValue([0, 0, retry]));
            } else {
              list.push({ score: nowMs, member });
              zsets.set(key, list);
              socket.write(encodeRespValue([1, Math.max(0, lim - list.length), 0]));
            }
            continue;
          }
          socket.write(encodeRespValue(null));
          continue;
        }

        if (cmd === 'SUBSCRIBE') {
          for (const ch of args.slice(1)) {
            subscribedTo.add(ch);
            let subs = pubsubChannels.get(ch);
            if (!subs) {
              subs = new Set();
              pubsubChannels.set(ch, subs);
            }
            subs.add(socket);
            socket.write(encodeRespValue(['subscribe', ch, subscribedTo.size]));
          }
          continue;
        }

        if (cmd === 'UNSUBSCRIBE') {
          const targets = args.length > 1 ? args.slice(1) : [...subscribedTo];
          for (const ch of targets) {
            subscribedTo.delete(ch);
            pubsubChannels.get(ch)?.delete(socket);
            socket.write(encodeRespValue(['unsubscribe', ch, subscribedTo.size]));
          }
          continue;
        }

        if (cmd === 'PUBLISH') {
          const ch = args[1];
          const msg = args[2];
          const subs = pubsubChannels.get(ch);
          let count = 0;
          if (subs) {
            for (const subSock of subs) {
              if (!subSock.destroyed) {
                subSock.write(encodeRespValue(['message', ch, msg]));
                count += 1;
              }
            }
          }
          socket.write(encodeRespValue(count));
          continue;
        }

        socket.write(Buffer.from(`-ERR unknown command ${cmd}\r\n`, 'utf8'));
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    port: address.port,
    url: `redis://127.0.0.1:${address.port}`,
    recordedCommands,
    dropAllSockets() {
      for (const s of [...sockets]) {
        s.destroy();
      }
    },
    async close() {
      for (const s of [...sockets]) {
        s.destroy();
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// ============================================================================
// 1. Retry & Transient Classification
// ============================================================================

test('retry: computeBackoffDelayMs bounds exponential delay and jitter', () => {
  assert.equal(
    computeBackoffDelayMs({ attempt: 1, baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0 }),
    100,
  );
  assert.equal(
    computeBackoffDelayMs({ attempt: 3, baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0 }),
    400,
  );
  assert.equal(
    computeBackoffDelayMs({ attempt: 10, baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0 }),
    1000,
  );
  assert.equal(
    computeBackoffDelayMs({ attempt: 2, baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0.25, random: () => 0 }),
    150,
  );
  assert.equal(
    computeBackoffDelayMs({ attempt: 2, baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0.25, random: () => 1 }),
    250,
  );
  assert.equal(
    computeBackoffDelayMs({ attempt: 6, baseDelayMs: 100, maxDelayMs: 500, jitterRatio: 0.25, random: () => 1 }),
    500,
  );
});

test('retry: isTransientError classifies transient vs permanent errors strictly', () => {
  assert.equal(isTransientError(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), true);
  assert.equal(isTransientError(Object.assign(new Error('connect'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })), true);
  assert.equal(isTransientError(Object.assign(new Error('rate'), { status: 429 })), true);
  assert.equal(isTransientError(Object.assign(new Error('bad gw'), { statusCode: 502 })), true);
  assert.equal(isTransientError(Object.assign(new Error('deadlock'), { code: '40P01' })), true);
  assert.equal(isTransientError(Object.assign(new Error('ser'), { code: '40001' })), true);
  assert.equal(isTransientError(Object.assign(new Error('abort'), { code: 'ABORT_ERR' })), true);

  assert.equal(isTransientError(Object.assign(new Error('bad req'), { status: 400 })), false);
  assert.equal(isTransientError(Object.assign(new Error('forbidden'), { status: 403 })), false);
  assert.equal(isTransientError(Object.assign(new Error('ssrf'), { code: 'SSRF_BLOCKED' })), false);
  assert.equal(isTransientError(Object.assign(new Error('egress'), { code: 'EGRESS_HOST_NOT_ALLOWED' })), false);
  assert.equal(isTransientError(Object.assign(new Error('val'), { code: 'VALIDATION_FAILED' })), false);
  assert.equal(isTransientError(Object.assign(new Error('caller'), { code: 'ABORT_ERR', callerAborted: true })), false);
});

test('retry: retryWithBackoff retries transient errors and honors AbortSignal', async () => {
  let calls = 0;
  const retryLog = [];
  const res = await retryWithBackoff(
    async () => {
      calls += 1;
      if (calls < 3) {
        const err = new Error('temporary failure');
        err.code = 'ECONNRESET';
        throw err;
      }
      return 'ok';
    },
    {
      maxAttempts: 4,
      baseDelayMs: 10,
      sleep: async () => {},
      onRetry: (ctx) => retryLog.push(ctx.attempt),
    },
  );
  assert.equal(res, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(retryLog, [1, 2]);

  // Does not retry permanent 4xx
  let permanentCalls = 0;
  await assert.rejects(
    retryWithBackoff(
      async () => {
        permanentCalls += 1;
        const err = new Error('bad input');
        err.status = 400;
        throw err;
      },
      { maxAttempts: 4, sleep: async () => {} },
    ),
    /bad input/,
  );
  assert.equal(permanentCalls, 1);

  // Aborts during backoff sleep immediately
  const ac = new AbortController();
  let abortedCalls = 0;
  const abortPromise = retryWithBackoff(
    async () => {
      abortedCalls += 1;
      const err = new Error('net down');
      err.code = 'ETIMEDOUT';
      throw err;
    },
    {
      maxAttempts: 5,
      baseDelayMs: 5_000,
      signal: ac.signal,
    },
  );
  setTimeout(() => ac.abort(new Error('caller cancelled')), 10);
  await assert.rejects(abortPromise, /caller cancelled/);
  assert.equal(abortedCalls, 1);
});

// ============================================================================
// 2. Circuit Breaker
// ============================================================================

test('circuit-breaker: transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED and invokes fallback', async () => {
  let clock = 1_000;
  const transitions = [];
  const breaker = createCircuitBreaker({
    name: 'outbound-test',
    failureThreshold: 3,
    volumeThreshold: 5,
    errorThresholdPercentage: 50,
    resetTimeoutMs: 500,
    halfOpenMaxCalls: 1,
    halfOpenSuccessThreshold: 2,
    now: () => clock,
    onStateChange: (ev) => transitions.push(`${ev.from}->${ev.to}`),
  });

  assert.equal(breaker.state, 'CLOSED');
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(
      breaker.execute(async () => {
        throw new Error(`boom-${i}`);
      }),
      /boom-/,
    );
  }
  assert.equal(breaker.state, 'OPEN');

  await assert.rejects(
    breaker.execute(async () => 'never-runs'),
    (err) => err instanceof CircuitBreakerOpenError && err.code === 'CIRCUIT_OPEN',
  );

  // Advance clock past resetTimeoutMs -> HALF_OPEN
  clock += 500;
  assert.equal(breaker.state, 'HALF_OPEN');

  // Probe concurrency bounded to halfOpenMaxCalls = 1
  let releaseProbe;
  const probeInFlight = breaker.execute(
    () => new Promise((resolve) => { releaseProbe = resolve; }),
  );
  await assert.rejects(
    breaker.execute(async () => 'concurrent-denied'),
    (err) => err instanceof CircuitBreakerOpenError,
  );
  releaseProbe('probe-1-ok');
  assert.equal(await probeInFlight, 'probe-1-ok');
  assert.equal(breaker.state, 'HALF_OPEN');

  // Second consecutive success closes circuit
  assert.equal(await breaker.execute(async () => 'probe-2-ok'), 'probe-2-ok');
  assert.equal(breaker.state, 'CLOSED');
  assert.deepEqual(transitions, ['CLOSED->OPEN', 'OPEN->HALF_OPEN', 'HALF_OPEN->CLOSED']);

  // HALF_OPEN probe failure re-opens immediately, and fallback runs when OPEN
  const fbBreaker = new CircuitBreaker({
    name: 'fb-test',
    failureThreshold: 1,
    resetTimeoutMs: 500,
    now: () => clock,
    fallback: (err, arg) => ({ degraded: true, reason: err.code || err.message, arg }),
  });
  const firstFallback = await fbBreaker.execute(async () => {
    throw new Error('down');
  }, 'req-1');
  assert.deepEqual(firstFallback, { degraded: true, reason: 'down', arg: 'req-1' });
  assert.equal(fbBreaker.state, 'OPEN');
  const openFallback = await fbBreaker.execute(async () => 'ok', 'req-2');
  assert.deepEqual(openFallback, { degraded: true, reason: 'CIRCUIT_OPEN', arg: 'req-2' });
});

test('circuit-breaker: timeout rejects cleanly without unhandled rejection leaks', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const breaker = createCircuitBreaker({ name: 'timeout-test', timeoutMs: 25 });
    await assert.rejects(
      breaker.execute(
        () => new Promise((_, reject) => {
          setTimeout(() => reject(new Error('late failure after timeout')), 45);
        }),
      ),
      (err) => err instanceof CircuitBreakerTimeoutError && err.code === 'CIRCUIT_TIMEOUT',
    );
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(unhandled.length, 0);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
});

// ============================================================================
// 3. L1 Striped LRU & RESP2/RESP3 Parser
// ============================================================================

test('cache-valkey: StripedLruCache enforces maxEntries, TTL, LRU, and tag invalidation', () => {
  let clock = 10_000;
  const lru = new StripedLruCache({ shards: 4, maxEntries: 4, now: () => clock });
  lru.set('a', 1, { ttlMs: 1_000, tags: ['user:1', 'feed'] });
  lru.set('b', 2, { ttlMs: 1_000, tags: ['user:1'] });
  lru.set('c', 3, { ttlMs: 1_000, tags: ['user:2'] });
  lru.set('d', 4, { ttlMs: 1_000, tags: ['user:2'] });
  assert.equal(lru.size, 4);

  // Adding 5th evicts 1 entry to stay <= maxEntries
  lru.set('e', 5, { ttlMs: 1_000 });
  assert.ok(lru.size <= 4);

  assert.ok(lru.invalidateTag('user:1') >= 1);
  assert.equal(lru.get('a'), undefined);
  assert.equal(lru.get('b'), undefined);

  clock += 1_500;
  assert.equal(lru.get('c'), undefined);
  assert.equal(lru.get('d'), undefined);
});

test('cache-valkey: RESP parser & encoder handle multi-byte UTF-8 and RESP2/RESP3 frames', () => {
  const encoded = encodeRespCommand(['SET', 'greeting', 'café 🚀']);
  assert.equal(Buffer.byteLength('café 🚀', 'utf8'), 10);
  assert.ok(encoded.toString('utf8').includes('$10\r\ncafé 🚀\r\n'));

  const parser = new RespParser();
  const payload = Buffer.concat([
    Buffer.from('+OK\r\n-ERR nope\r\n:42\r\n$10\r\ncafé 🚀\r\n', 'utf8'),
    Buffer.from('#t\r\n_\r\n,3.5\r\n=9\r\ntxt:hello\r\n%1\r\n$1\r\na\r\n:7\r\n>2\r\n$7\r\nmessage\r\n$2\r\nhi\r\n', 'utf8'),
  ]);
  // Feed 3 bytes at a time to test incremental TCP chunk boundaries
  const frames = [];
  for (let i = 0; i < payload.length; i += 3) {
    frames.push(...parser.feed(payload.subarray(i, i + 3)));
  }
  assert.equal(frames.length, 10);
  assert.equal(frames[0].value, 'OK');
  assert.equal(frames[1].kind, 'error');
  assert.equal(frames[2].value, 42);
  assert.equal(frames[3].value, 'café 🚀');
  assert.equal(frames[4].value, true);
  assert.equal(frames[5].value, null);
  assert.equal(frames[6].value, 3.5);
  assert.equal(frames[7].value, 'hello');
  assert.deepEqual(frames[8].value, { a: 7 });
  assert.equal(frames[9].kind, 'push');
  assert.deepEqual(frames[9].value, ['message', 'hi']);
});

// ============================================================================
// 4. Live Loopback RESP Client, Valkey Cache, Leases, Quotas, Rate Limit & PubSub
// ============================================================================

test('cache-valkey: enforces TLS in staging/live on non-loopback Valkey hosts', () => {
  assert.throws(
    () => createValkeyCacheClient({
      url: 'redis://valkey.internal.example:6379',
      env: { MANFUND_MODE: 'live' },
    }),
    /VALKEY_TLS_REQUIRED/,
  );

  // rediss:// is allowed in live
  const tlsClient = createValkeyCacheClient({
    url: 'rediss://valkey.internal.example:6380',
    env: { MANFUND_MODE: 'live' },
  });
  assert.equal(tlsClient.hasValkey, true);
});

test('cache-valkey: RESP client rejects pending waiters immediately on socket drop', async () => {
  const srv = await startMockRespServer({ hangOnCommand: 'GET' });
  const client = createRespClient({
    url: srv.url,
    commandTimeoutMs: 5_000,
    autoReconnect: false,
  });
  try {
    assert.equal(await client.ping(), 'PONG');
    const pending = client.sendCommand(['GET', 'slow-key']);
    setTimeout(() => srv.dropAllSockets(), 20);
    await assert.rejects(pending, (err) => err instanceof Error);
  } finally {
    await client.close();
    await srv.close();
  }
});

test('cache-valkey: getOrSet singleflight, error cleanup, race_condition_ttl, leases, quota, rate limit & pubsub over RESP', async () => {
  const srv = await startMockRespServer();
  let clock = 100_000;
  const cache = createValkeyCacheClient({
    url: srv.url,
    now: () => clock,
    random: () => 0.5,
  });

  try {
    // 1. Singleflight coalesces concurrent loaders
    let loadCount = 0;
    let releaseLoad;
    const loaderGate = new Promise((resolve) => { releaseLoad = resolve; });
    const p1 = cache.getOrSet('sf-key', async () => {
      loadCount += 1;
      await loaderGate;
      return { greeting: 'café 🚀' };
    }, { ttlMs: 1_000, raceConditionTtlMs: 2_000, jitterRatio: 0, tags: ['tag:sf'] });
    const p2 = cache.getOrSet('sf-key', async () => {
      loadCount += 1;
      return { greeting: 'should-not-run' };
    }, { ttlMs: 1_000, raceConditionTtlMs: 2_000, jitterRatio: 0 });
    releaseLoad();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual(r1, { greeting: 'café 🚀' });
    assert.deepEqual(r2, { greeting: 'café 🚀' });
    assert.equal(loadCount, 1);

    // 2. Forem race_condition_ttl: after fresh TTL expires, while leader refreshes in-flight,
    // concurrent caller receives stale value immediately without blocking.
    clock += 1_500;
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
    const refreshPromise = cache.getOrSet('sf-key', async () => {
      await refreshGate;
      return { greeting: 'fresh-v2' };
    }, { ttlMs: 1_000, raceConditionTtlMs: 2_000, jitterRatio: 0, tags: ['tag:sf'] });
    const staleFast = await cache.getOrSet('sf-key', async () => ({ greeting: 'never' }), {
      ttlMs: 1_000,
      raceConditionTtlMs: 2_000,
    });
    assert.deepEqual(staleFast, { greeting: 'café 🚀' });
    releaseRefresh();
    assert.deepEqual(await refreshPromise, { greeting: 'fresh-v2' });

    // 3. Singleflight cleans up inFlight in finally when loader rejects
    let errAttempts = 0;
    await assert.rejects(
      cache.getOrSet('err-key', async () => {
        errAttempts += 1;
        throw new Error('loader failed');
      }),
      /loader failed/,
    );
    const recovered = await cache.getOrSet('err-key', async () => {
      errAttempts += 1;
      return 'recovered';
    });
    assert.equal(recovered, 'recovered');
    assert.equal(errAttempts, 2);

    // 4. Tag invalidation clears both L1 and L2
    await cache.invalidateTag('tag:sf');
    assert.equal(await cache.get('sf-key'), undefined);

    // 5. Distributed lease via Valkey SET NX PX + Lua renew/release
    const lease1 = await cache.acquireLease('job:export', { ttlMs: 5_000 });
    assert.equal(lease1.acquired, true);
    assert.equal(lease1.backend, 'valkey');
    const lease2 = await cache.acquireLease('job:export', { ttlMs: 5_000 });
    assert.equal(lease2.acquired, false);
    assert.equal(await lease1.renew(8_000), true);
    assert.equal(await lease1.release(), true);
    const lease3 = await cache.acquireLease('job:export', { ttlMs: 5_000 });
    assert.equal(lease3.acquired, true);
    await lease3.release();

    // 6. Per-tenant quota
    const q1 = await cache.checkTenantQuota({ tenantId: 'org-1', resource: 'export', increment: 2, limit: 3 });
    assert.equal(q1.allowed, true);
    assert.equal(q1.current, 2);
    assert.equal(q1.remaining, 1);
    assert.equal(q1.backend, 'valkey');

    const q2 = await cache.checkTenantQuota({ tenantId: 'org-1', resource: 'export', increment: 2, limit: 3 });
    assert.equal(q2.allowed, false);
    assert.equal(q2.current, 2);
    assert.equal(q2.remaining, 1);

    // 7. Sliding-window rate limit
    const rl1 = await cache.checkSlidingWindowRateLimit({ bucket: 'api', subjectKey: 'acct-1', limit: 2, windowSeconds: 60 });
    const rl2 = await cache.checkSlidingWindowRateLimit({ bucket: 'api', subjectKey: 'acct-1', limit: 2, windowSeconds: 60 });
    const rl3 = await cache.checkSlidingWindowRateLimit({ bucket: 'api', subjectKey: 'acct-1', limit: 2, windowSeconds: 60 });
    assert.equal(rl1.allowed, true);
    assert.equal(rl2.allowed, true);
    assert.equal(rl3.allowed, false);
    assert.equal(rl3.backend, 'valkey');
    assert.ok(rl3.retryAfterSeconds >= 1);

    // 8. Pub/Sub adapter over dedicated subscriber & publisher RESP sockets
    const pubsub = cache.createPubSubAdapter();
    const received = [];
    const unsub = await pubsub.subscribe('rt:chan:1', (msg, ch) => {
      received.push({ ch, msg });
    });
    const pubRes = await pubsub.publish('rt:chan:1', JSON.stringify({ hello: 'world' }));
    assert.equal(pubRes.backend, 'valkey');
    assert.equal(pubRes.delivered, 1);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(received.length, 1);
    assert.equal(received[0].ch, 'rt:chan:1');
    assert.equal(JSON.parse(received[0].msg).hello, 'world');
    await unsub();
    await pubsub.close();
  } finally {
    await cache.close();
    await srv.close();
  }
});

test('cache-valkey: PG advisory lock pins single PoolClient and discards client if unlock fails', async () => {
  const heldLocks = new Set();
  const releaseCalls = [];
  let clientSeq = 0;

  const makeMockPool = ({ failUnlock = false } = {}) => ({
    async connect() {
      clientSeq += 1;
      const clientId = clientSeq;
      const queryLog = [];
      return {
        clientId,
        async query(sql, params) {
          queryLog.push({ sql, params });
          const lockKey = params[0];
          if (sql.includes('pg_try_advisory_lock')) {
            if (heldLocks.has(lockKey)) {
              return { rows: [{ acquired: false }] };
            }
            heldLocks.add(lockKey);
            return { rows: [{ acquired: true }] };
          }
          if (sql.includes('pg_advisory_unlock')) {
            if (failUnlock) {
              throw new Error('connection terminated during unlock');
            }
            heldLocks.delete(lockKey);
            return { rows: [{ unlocked: true }] };
          }
          throw new Error(`Unexpected SQL: ${sql}`);
        },
        release(discard = false) {
          releaseCalls.push({ clientId, discard: Boolean(discard), queryCount: queryLog.length });
        },
      };
    },
    async query(sql, params) {
      if (sql.includes('mf_governance.check_rate_limit')) {
        return { rows: [{ data: { allowed: true, remaining: Number(params[2]) - 1, retryAfterSeconds: 0 } }] };
      }
      throw new Error(`Unexpected pool query: ${sql}`);
    },
  });

  const cache = createValkeyCacheClient({ env: {} });
  assert.equal(cache.hasValkey, false);

  const okPool = makeMockPool({ failUnlock: false });
  const lease1 = await cache.acquireLease('cron:retention', { pgPool: okPool });
  assert.equal(lease1.acquired, true);
  assert.equal(lease1.backend, 'pg');

  // Contended lease must fail and release its checked-out client immediately
  const lease2 = await cache.acquireLease('cron:retention', { pgPool: okPool });
  assert.equal(lease2.acquired, false);
  assert.equal(releaseCalls.length, 1);
  assert.equal(releaseCalls[0].discard, false);

  // Release pinned client executes unlock on the SAME client
  assert.equal(await lease1.release(), true);
  assert.equal(releaseCalls.length, 2);
  assert.equal(releaseCalls[1].clientId, 1);
  assert.equal(releaseCalls[1].queryCount, 2);
  assert.equal(releaseCalls[1].discard, false);

  // Broken unlock MUST discard client (release(true))
  const brokenPool = makeMockPool({ failUnlock: true });
  const brokenLease = await cache.acquireLease('cron:broken', { pgPool: brokenPool });
  assert.equal(brokenLease.acquired, true);
  assert.equal(await brokenLease.release(), false);
  assert.equal(releaseCalls[2].discard, true);

  // PG fallback for sliding-window rate limit
  const rl = await cache.checkSlidingWindowRateLimit({
    bucket: 'login',
    subjectKey: 'ip:127.0.0.1',
    limit: 5,
    windowSeconds: 60,
    pgPool: okPool,
  });
  assert.equal(rl.backend, 'pg');
  assert.equal(rl.allowed, true);
  assert.equal(rl.remaining, 4);

  // Memory fallback pubsub when VALKEY_URL is unset
  const pubsub = cache.createPubSubAdapter();
  assert.equal(pubsub.backend, 'memory');
  const msgs = [];
  await pubsub.subscribe('local:ch', (m) => msgs.push(m));
  await pubsub.publish('local:ch', 'ping');
  assert.deepEqual(msgs, ['ping']);
  await pubsub.close();
  await cache.close();
});

// ============================================================================
// 5. DB Pools & Safe Read Replica Routing
// ============================================================================

test('db-pools: resolvePgConnectionConfig respects env defaults, read optionality, and staging/live TLS', () => {
  const localApi = resolvePgConnectionConfig({ role: 'api', env: {} });
  assert.equal(localApi.host, '127.0.0.1');
  assert.equal(localApi.port, 5432);
  assert.equal(localApi.database, 'manfund_synthetic');
  assert.equal(localApi.user, 'mf_auth');
  assert.equal(localApi.ssl, false);

  const localWorker = resolvePgConnectionConfig({
    role: 'worker',
    env: { WORKER_PG_PORT: '55432', WORKER_PG_HOST: '127.0.0.1' },
  });
  assert.equal(localWorker.port, 55432);
  assert.equal(localWorker.user, 'mf_processor');
  assert.equal(localWorker.ssl, false);

  assert.equal(resolvePgConnectionConfig({ role: 'api', kind: 'read', env: {} }), null);

  const readCfg = resolvePgConnectionConfig({
    role: 'api',
    kind: 'read',
    env: { DATABASE_READ_URL: 'postgresql://mf_auth@replica.internal:5432/manfund_live?sslmode=require' },
  });
  assert.equal(readCfg.host, 'replica.internal');
  assert.deepEqual(readCfg.ssl, { rejectUnauthorized: true });

  assert.throws(
    () => resolvePgConnectionConfig({ role: 'api', env: { MANFUND_MODE: 'live' } }),
    /PG_CONFIG_REQUIRED_NON_LOCAL/,
  );
  assert.throws(
    () => resolvePgConnectionConfig({
      role: 'api',
      env: { MANFUND_MODE: 'staging', DATABASE_URL: 'postgresql://mf_auth@db.internal:5432/mf?sslmode=disable' },
    }),
    /PG_TLS_REQUIRED_NON_LOCAL/,
  );
});

test('db-pools: isSafeReadReplicaRoute strictly enforces allowlist and denies Vault/mutating routes', () => {
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/profile/public?handle=alice'), true);
  assert.equal(isSafeReadReplicaRoute('HEAD', '/api/v1/profile/taxonomy'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/profile/crafts/list'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/search?q=audio'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/discovery/trends'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/list'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/events/podcasts'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/marketplace/search'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/credits/public'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/credits/orgs/showcases'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/community/feed/timeline'), true);

  assert.equal(isSafeReadReplicaRoute('POST', '/api/v1/articles/list'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/engagements/vault'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/hiring/applications'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/prodops/runs'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/auth/session'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/governance/reports'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/moderation/worker/dlq'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/media/presign'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/assessments/123'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/sandbox/state'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/realtime/health'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/superset/status'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/publish'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/discovery/callback'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/discovery/../auth/me'), false);
});

test('db-pools: createDbPoolRouter routes safe reads to replica and falls back to primary', async () => {
  const calls = [];
  let replicaShouldFail = false;
  const primaryPool = {
    async query(sql) {
      calls.push({ role: 'primary', sql });
      return { rowCount: 1, rows: [{ from: 'primary' }] };
    },
    async end() { calls.push({ role: 'primary', end: true }); },
  };
  const readPool = {
    async query(sql) {
      calls.push({ role: 'read', sql });
      if (replicaShouldFail) {
        const err = new Error('read-only replica disconnected');
        err.code = '57P01';
        throw err;
      }
      return { rowCount: 1, rows: [{ from: 'read' }] };
    },
    async end() { calls.push({ role: 'read', end: true }); },
  };

  const fallbacks = [];
  const router = createDbPoolRouter({
    primaryPool,
    readPool,
    onFallback: (ctx) => fallbacks.push(ctx.path),
  });

  const r1 = await router.queryRead('SELECT 1', [], { method: 'GET', path: '/api/v1/articles/list' });
  assert.equal(r1.rows[0].from, 'read');

  const r2 = await router.queryRead('SELECT 2', [], { method: 'GET', path: '/api/v1/engagements/secret' });
  assert.equal(r2.rows[0].from, 'primary');

  replicaShouldFail = true;
  const r3 = await router.queryRead('SELECT 3', [], { method: 'GET', path: '/api/v1/discovery/trends' });
  assert.equal(r3.rows[0].from, 'primary');
  assert.deepEqual(fallbacks, ['/api/v1/discovery/trends']);

  await router.close();
  assert.equal(calls.filter(c => c.end).length, 2);
});

// ============================================================================
// 6. Service Discovery
// ============================================================================

test('service-discovery: enforces URL > HOST+PORT > default precedence and non-local https', () => {
  assert.equal(resolveServiceUrl('api', { env: {} }), 'http://127.0.0.1:3001');
  assert.equal(resolveServiceUrl('realtime', { env: {} }), 'http://127.0.0.1:3002');
  assert.equal(resolveServiceUrl('oidc', { env: {} }), 'http://127.0.0.1:18080/realms/manfund');

  // Preserves API_PORT and REALTIME_PORT overrides
  assert.equal(resolveServiceUrl('api', { env: { API_PORT: '43001' } }), 'http://127.0.0.1:43001');
  assert.equal(resolveServiceUrl('realtime', { env: { REALTIME_PORT: '43002' } }), 'http://127.0.0.1:43002');

  // Explicit URL beats HOST+PORT
  assert.equal(
    resolveServiceUrl('api', {
      env: { API_INTERNAL_URL: 'http://api.internal:8080', API_HOST: '10.0.0.2', API_PORT: '9000' },
    }),
    'http://api.internal:8080',
  );

  // resolveServiceHostPort for TCP services
  assert.deepEqual(
    resolveServiceHostPort('clamd', { env: { CLAMD_HOST: '127.0.0.2', CLAMD_PORT: '13310' } }),
    { host: '127.0.0.2', port: 13310, protocol: 'tcp:', url: 'tcp://127.0.0.2:13310' },
  );

  // Enforces https: for non-loopback/non-internal URLs in staging/live
  assert.throws(
    () => resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'live', API_URL: 'http://api.manfund.example:3001' },
    }),
    /NON_LOCAL_TLS_REQUIRED:api/,
  );
  assert.equal(
    resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'live', API_URL: 'https://api.manfund.example' },
    }),
    'https://api.manfund.example',
  );
});

// ============================================================================
// 7. H3 M1 Adversarial Regression Tests
// ============================================================================

test('cache-valkey: createRespClient destroys socket on failed AUTH without leaking TCP connections', async () => {
  let openServerSockets = 0;
  const serverSockets = new Set();
  const srv = net.createServer((sock) => {
    openServerSockets += 1;
    serverSockets.add(sock);
    sock.on('close', () => {
      openServerSockets -= 1;
      serverSockets.delete(sock);
    });
    sock.on('data', () => {
      sock.write(Buffer.from('-WRONGPASS invalid credentials\r\n', 'ascii'));
    });
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const client = createRespClient({
    url: `redis://:wrong-pass@127.0.0.1:${port}`,
    commandTimeoutMs: 500,
    autoReconnect: false,
  });

  try {
    await assert.rejects(client.ping(), /WRONGPASS/);
    await assert.rejects(client.ping(), /WRONGPASS/);
    await assert.rejects(client.ping(), /WRONGPASS/);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const leakedBeforeClose = openServerSockets;
    await client.close();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(leakedBeforeClose, 0, 'failed AUTH sockets must be destroyed immediately');
    assert.equal(openServerSockets, 0, 'client.close() must leave zero leaked sockets');
  } finally {
    await client.close();
    for (const s of serverSockets) s.destroy();
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('cache-valkey: Pub/Sub multi-channel reconnect resubscribe does not desync subsequent commands', async () => {
  const sockets = new Set();
  const subsBySocket = new Map();
  let reconnectPhase = false;
  let sawReconnectSubscribe = null;
  const notifyReconnectSubscribe = new Promise((resolve) => {
    sawReconnectSubscribe = resolve;
  });

  const srv = net.createServer((sock) => {
    sockets.add(sock);
    subsBySocket.set(sock, new Set());
    let rx = Buffer.alloc(0);
    sock.on('close', () => {
      sockets.delete(sock);
      subsBySocket.delete(sock);
    });
    sock.on('data', (chunk) => {
      rx = Buffer.concat([rx, chunk]);
      const parsed = parseRespArrays(rx);
      rx = parsed.remaining;
      for (const args of parsed.commands) {
        const cmd = String(args[0] || '').toUpperCase();
        if (cmd === 'SUBSCRIBE') {
          const channels = args.slice(1);
          const set = subsBySocket.get(sock);
          if (reconnectPhase && channels.includes('ch1')) {
            if (channels.length > 1) {
              // Variadic SUBSCRIBE replies with 1 frame per channel; stagger the 2nd frame.
              set.add(channels[0]);
              sock.write(encodeRespValue(['subscribe', channels[0], set.size]));
              setTimeout(() => {
                if (!sock.destroyed) {
                  set.add(channels[1]);
                  sock.write(encodeRespValue(['subscribe', channels[1], set.size]));
                }
              }, 25);
            } else {
              set.add(channels[0]);
              sock.write(encodeRespValue(['subscribe', channels[0], set.size]));
            }
            sawReconnectSubscribe();
            continue;
          }
          if (reconnectPhase && channels.length === 1 && channels[0] === 'ch3') {
            setTimeout(() => {
              if (!sock.destroyed) {
                set.add('ch3');
                sock.write(encodeRespValue(['subscribe', 'ch3', set.size]));
              }
            }, 60);
            continue;
          }
          for (const ch of channels) {
            set.add(ch);
            sock.write(encodeRespValue(['subscribe', ch, set.size]));
          }
        } else if (cmd === 'PUBLISH') {
          const ch = args[1];
          const msg = args[2];
          let count = 0;
          for (const [subSock, set] of subsBySocket.entries()) {
            if (set.has(ch) && !subSock.destroyed) {
              subSock.write(encodeRespValue(['message', ch, msg]));
              count += 1;
            }
          }
          sock.write(encodeRespValue(count));
        }
      }
    });
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const cache = createValkeyCacheClient({ url: `redis://127.0.0.1:${port}` });
  const pubsub = cache.createPubSubAdapter();
  const got = [];

  try {
    await pubsub.subscribe('ch1', (m) => got.push(['ch1', m]));
    await pubsub.subscribe('ch2', (m) => got.push(['ch2', m]));

    reconnectPhase = true;
    for (const s of [...sockets]) s.destroy();
    await notifyReconnectSubscribe;
    await new Promise((resolve) => setTimeout(resolve, 10));

    await pubsub.subscribe('ch3', (m) => got.push(['ch3', m]));
    const pub3 = await pubsub.publish('ch3', 'after-reconnect');
    assert.equal(pub3.delivered, 1, 'subscribe(ch3) must not resolve early on stale multi-channel ack');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(got.some(([ch, m]) => ch === 'ch3' && m === 'after-reconnect'));
  } finally {
    await pubsub.close();
    await cache.close();
    for (const s of [...sockets]) s.destroy();
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('db-pools: isSafeReadReplicaRoute rejects raw path traversal and backslash bypasses before URL normalization', () => {
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/engagements/../articles/list'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/list\\..\\engagements'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/%252e%252e/engagements/vault'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/%2e%2e/engagements'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/%5c..%5cengagements'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/list\0/secret'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/articles/%00/secret'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '//evil.com/api/v1/articles/list'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/search?q=a&page=1'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/search?q=a..b&page=1'), true);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/search?q=a&mutate=1'), false);
  assert.equal(isSafeReadReplicaRoute('GET', '/api/v1/opportunities/search?q=a&token=xyz'), false);
});

test('cache-valkey: createRespClient destroys socket on failed SELECT handshake', async () => {
  let openServerSockets = 0;
  const serverSockets = new Set();
  const srv = net.createServer((sock) => {
    openServerSockets += 1;
    serverSockets.add(sock);
    sock.on('close', () => {
      openServerSockets -= 1;
      serverSockets.delete(sock);
    });
    sock.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (text.includes('SELECT')) {
        sock.write(Buffer.from('-ERR DB index is out of range\r\n', 'ascii'));
      } else {
        sock.write(Buffer.from('+OK\r\n', 'ascii'));
      }
    });
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const client = createRespClient({
    url: `redis://127.0.0.1:${port}/99`,
    commandTimeoutMs: 500,
    autoReconnect: false,
  });

  try {
    await assert.rejects(client.ping(), /DB index is out of range/);
    await assert.rejects(client.ping(), /DB index is out of range/);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(openServerSockets, 0, 'failed SELECT sockets must be destroyed immediately');
  } finally {
    await client.close();
    for (const s of serverSockets) s.destroy();
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('cache-valkey: reconnect continues across multiple ECONNREFUSED attempts and Pub/Sub auto-resubscribes', async () => {
  function startPubSubMockServer() {
    const sockets = new Set();
    const subsBySocket = new Map();
    const srv = net.createServer((sock) => {
      sockets.add(sock);
      subsBySocket.set(sock, new Set());
      let rx = Buffer.alloc(0);
      sock.on('close', () => {
        sockets.delete(sock);
        subsBySocket.delete(sock);
      });
      sock.on('data', (chunk) => {
        rx = Buffer.concat([rx, chunk]);
        const parsed = parseRespArrays(rx);
        rx = parsed.remaining;
        for (const args of parsed.commands) {
          const cmd = String(args[0] || '').toUpperCase();
          if (cmd === 'PING') {
            sock.write(Buffer.from('+PONG\r\n', 'ascii'));
          } else if (cmd === 'SUBSCRIBE') {
            const set = subsBySocket.get(sock);
            for (const ch of args.slice(1)) {
              set.add(ch);
              sock.write(encodeRespValue(['subscribe', ch, set.size]));
            }
          } else if (cmd === 'PUBLISH') {
            const ch = args[1];
            const msg = args[2];
            let count = 0;
            for (const [subSock, set] of subsBySocket.entries()) {
              if (set.has(ch) && !subSock.destroyed) {
                subSock.write(encodeRespValue(['message', ch, msg]));
                count += 1;
              }
            }
            sock.write(encodeRespValue(count));
          }
        }
      });
    });
    return {
      srv,
      subsBySocket,
      async stop() {
        for (const s of [...sockets]) s.destroy();
        await new Promise((resolve) => srv.close(resolve));
      },
    };
  }

  const m1 = startPubSubMockServer();
  await new Promise((resolve) => m1.srv.listen(0, '127.0.0.1', resolve));
  const { port } = m1.srv.address();

  const subErrors = [];
  let onReconnectResolve;
  const reconnectedPromise = new Promise((resolve) => {
    onReconnectResolve = resolve;
  });

  const cache = createValkeyCacheClient({
    url: `redis://127.0.0.1:${port}`,
    respClientFactory: (opts) => createRespClient({
      ...opts,
      reconnectBaseMs: 25,
      reconnectMaxMs: 50,
      connectTimeoutMs: 500,
      commandTimeoutMs: 500,
      onError: (err) => {
        if (opts.subscribeMode) subErrors.push(err?.code || err?.message);
        opts.onError?.(err);
      },
      onReconnect: opts.onReconnect
        ? async () => {
            await opts.onReconnect();
            onReconnectResolve();
          }
        : null,
    }),
  });

  const pubsub = cache.createPubSubAdapter();
  const received = [];
  let m2 = null;

  try {
    await pubsub.subscribe('ch:recon:1', (msg) => received.push(['ch:recon:1', msg]));
    await pubsub.subscribe('ch:recon:2', (msg) => received.push(['ch:recon:2', msg]));

    const initialPub = await pubsub.publish('ch:recon:1', 'before-drop');
    assert.equal(initialPub.delivered, 1);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(received.some(([ch, msg]) => ch === 'ch:recon:1' && msg === 'before-drop'));

    // Close server so socket drops and multiple reconnect attempts fail with ECONNREFUSED.
    await m1.stop();

    const deadline = Date.now() + 3_000;
    while (subErrors.filter(code => code === 'ECONNREFUSED').length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const refusedCount = subErrors.filter(code => code === 'ECONNREFUSED').length;
    assert.ok(refusedCount >= 2, `expected >= 2 ECONNREFUSED reconnect attempts, got ${refusedCount}`);

    // Bring a new server up on the same port and verify reconnect + sequential resubscribe succeeds.
    m2 = startPubSubMockServer();
    await new Promise((resolve) => m2.srv.listen(port, '127.0.0.1', resolve));

    await Promise.race([
      reconnectedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Pub/Sub reconnect timed out')), 3_000)),
    ]);

    const post1 = await pubsub.publish('ch:recon:1', 'after-drop-1');
    const post2 = await pubsub.publish('ch:recon:2', 'after-drop-2');
    assert.equal(post1.delivered, 1);
    assert.equal(post2.delivered, 1);

    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(received.some(([ch, msg]) => ch === 'ch:recon:1' && msg === 'after-drop-1'));
    assert.ok(received.some(([ch, msg]) => ch === 'ch:recon:2' && msg === 'after-drop-2'));
  } finally {
    await pubsub.close();
    await cache.close();
    if (m2) await m2.stop();
  }
});

test('cache-valkey: in-memory fallback prunes expired localLocks and localWindows entries', async () => {
  let clock = 50_000;
  const cache = createValkeyCacheClient({
    env: {},
    now: () => clock,
    random: () => 0.5,
  });
  const statsSym = Symbol.for('manfund.valkey.fallbackStats');

  try {
    // 1. localLocks pruning
    const lockA = await cache.acquireLease('lease-a', { ttlMs: 1_000 });
    const lockB = await cache.acquireLease('lease-b', { ttlMs: 5_000 });
    assert.equal(lockA.acquired, true);
    assert.equal(lockA.backend, 'memory');
    assert.equal(lockB.acquired, true);
    assert.equal(cache[statsSym].localLocksSize, 2);

    // Advance past lease-a expiry (51_000) while lease-b remains active (55_000)
    clock += 1_500;
    const lockC = await cache.acquireLease('lease-c', { ttlMs: 1_000 });
    assert.equal(lockC.acquired, true);
    assert.equal(cache[statsSym].localLocksSize, 2, 'expired lease-a must be pruned on next acquireLease');
    assert.equal(await lockA.renew(), false);
    assert.equal(await lockA.release(), false);

    // Advance past all remaining locks
    clock += 10_000;
    const lockD = await cache.acquireLease('lease-d', { ttlMs: 1_000 });
    assert.equal(lockD.acquired, true);
    assert.equal(cache[statsSym].localLocksSize, 1, 'all expired locks must be pruned');
    await lockD.release();

    // 2. localWindows pruning
    const rlU1a = await cache.checkSlidingWindowRateLimit({
      bucket: 'api',
      subjectKey: 'u1',
      limit: 2,
      windowSeconds: 10,
    });
    const rlU1b = await cache.checkSlidingWindowRateLimit({
      bucket: 'api',
      subjectKey: 'u1',
      limit: 2,
      windowSeconds: 10,
    });
    const rlU2 = await cache.checkSlidingWindowRateLimit({
      bucket: 'api',
      subjectKey: 'u2',
      limit: 2,
      windowSeconds: 30,
    });
    assert.equal(rlU1a.backend, 'memory');
    assert.equal(rlU1b.remaining, 0);
    assert.equal(rlU2.allowed, true);
    assert.equal(cache[statsSym].localWindowsSize, 2);

    // Advance past u1's 10s window while u2's 30s window stays active
    clock += 15_000;
    const rlU3 = await cache.checkSlidingWindowRateLimit({
      bucket: 'api',
      subjectKey: 'u3',
      limit: 2,
      windowSeconds: 10,
    });
    assert.equal(rlU3.allowed, true);
    assert.equal(cache[statsSym].localWindowsSize, 2, 'expired api:u1 window must be deleted, not kept empty');

    // Advance past both u2 and u3 windows
    clock += 35_000;
    const rlU1Fresh = await cache.checkSlidingWindowRateLimit({
      bucket: 'api',
      subjectKey: 'u1',
      limit: 2,
      windowSeconds: 10,
    });
    assert.equal(rlU1Fresh.allowed, true);
    assert.equal(rlU1Fresh.remaining, 1);
    assert.equal(cache[statsSym].localWindowsSize, 1, 'all expired sliding-window entries must be pruned');
  } finally {
    await cache.close();
  }
});
