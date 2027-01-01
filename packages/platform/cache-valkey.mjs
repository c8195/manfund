import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { createCircuitBreaker } from './circuit-breaker.mjs';
import { isNonLocalRuntimeMode } from './http-middleware.mjs';
import { computeBackoffDelayMs } from './retry.mjs';
import { isLoopbackHostname } from './service-discovery.mjs';

const DEFAULT_CONNECT_TIMEOUT_MS = 1_500;
const DEFAULT_COMMAND_TIMEOUT_MS = 1_500;
const DEFAULT_L1_SHARDS = 16;
const DEFAULT_L1_MAX_ENTRIES = 4_096;

function fnv1a32(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function computeJitteredTtlMs(ttlMs, jitterRatio, random = Math.random) {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return 0;
  const safeJitter = Number.isFinite(jitterRatio) ? Math.min(0.5, Math.max(0, jitterRatio)) : 0;
  if (safeJitter === 0) return Math.round(ttlMs);
  const r = Number(random());
  const unit = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5;
  const factor = 1 + ((unit * 2) - 1) * safeJitter;
  return Math.max(1, Math.round(ttlMs * factor));
}

/**
 * In-process sharded L1 LRU cache with TTL expiration and tag-based invalidation.
 */
export class StripedLruCache {
  #shards;
  #maxEntries;
  #now;
  #shardMaps;
  #shardCapacity;
  #tagIndex = new Map();
  #totalSize = 0;

  constructor({
    shards = DEFAULT_L1_SHARDS,
    maxEntries = DEFAULT_L1_MAX_ENTRIES,
    now = Date.now,
  } = {}) {
    this.#shards = Number.isFinite(shards) ? Math.max(1, Math.trunc(shards)) : DEFAULT_L1_SHARDS;
    this.#maxEntries = Number.isFinite(maxEntries) ? Math.max(1, Math.trunc(maxEntries)) : DEFAULT_L1_MAX_ENTRIES;
    this.#now = typeof now === 'function' ? now : Date.now;
    this.#shardCapacity = Math.max(1, Math.ceil(this.#maxEntries / this.#shards));
    this.#shardMaps = Array.from({ length: this.#shards }, () => new Map());
  }

  get size() {
    return this.#totalSize;
  }

  #shardFor(key) {
    return this.#shardMaps[fnv1a32(String(key)) % this.#shards];
  }

  #detachTags(key, tags) {
    if (!tags || tags.size === 0) return;
    for (const tag of tags) {
      const set = this.#tagIndex.get(tag);
      if (!set) continue;
      set.delete(key);
      if (set.size === 0) {
        this.#tagIndex.delete(tag);
      }
    }
  }

  #attachTags(key, tags) {
    if (!tags || tags.size === 0) return;
    for (const tag of tags) {
      let set = this.#tagIndex.get(tag);
      if (!set) {
        set = new Set();
        this.#tagIndex.set(tag, set);
      }
      set.add(key);
    }
  }

  #deleteFromShard(shard, key) {
    const existing = shard.get(key);
    if (!existing) return false;
    shard.delete(key);
    this.#totalSize = Math.max(0, this.#totalSize - 1);
    this.#detachTags(key, existing.tags);
    return true;
  }

  #evictOne(preferredShard) {
    if (preferredShard && preferredShard.size > 0) {
      const oldestKey = preferredShard.keys().next().value;
      if (oldestKey !== undefined) {
        this.#deleteFromShard(preferredShard, oldestKey);
        return true;
      }
    }
    for (const shard of this.#shardMaps) {
      if (shard.size > 0) {
        const oldestKey = shard.keys().next().value;
        if (oldestKey !== undefined) {
          this.#deleteFromShard(shard, oldestKey);
          return true;
        }
      }
    }
    return false;
  }

  getEntry(key, { allowStale = false } = {}) {
    const k = String(key);
    const shard = this.#shardFor(k);
    const entry = shard.get(k);
    if (!entry) return null;

    const current = this.#now();
    const hardExpired = entry.staleUntil !== undefined && current >= entry.staleUntil;
    if (hardExpired) {
      this.#deleteFromShard(shard, k);
      return null;
    }

    const freshExpired = entry.freshUntil !== undefined && current >= entry.freshUntil;
    if (freshExpired && !allowStale) {
      if (entry.staleUntil === undefined || entry.staleUntil <= entry.freshUntil) {
        this.#deleteFromShard(shard, k);
      }
      return null;
    }

    // Touch LRU order
    shard.delete(k);
    shard.set(k, entry);

    return {
      value: entry.value,
      stale: freshExpired,
      freshUntil: entry.freshUntil,
      staleUntil: entry.staleUntil,
    };
  }

  get(key) {
    const hit = this.getEntry(key, { allowStale: false });
    return hit ? hit.value : undefined;
  }

  set(key, value, { ttlMs = 30_000, staleTtlMs = 0, tags = [] } = {}) {
    const k = String(key);
    const shard = this.#shardFor(k);
    if (shard.has(k)) {
      this.#deleteFromShard(shard, k);
    }

    if (Number.isFinite(ttlMs) && ttlMs <= 0 && (!Number.isFinite(staleTtlMs) || staleTtlMs <= 0)) {
      return;
    }

    while (this.#totalSize >= this.#maxEntries || shard.size >= this.#shardCapacity) {
      const evicted = this.#evictOne(shard.size >= this.#shardCapacity ? shard : null);
      if (!evicted) break;
    }

    const current = this.#now();
    const safeTtl = Number.isFinite(ttlMs) ? Math.max(0, ttlMs) : Infinity;
    const safeStale = Number.isFinite(staleTtlMs) ? Math.max(0, staleTtlMs) : 0;
    const freshUntil = safeTtl === Infinity ? Infinity : current + safeTtl;
    const staleUntil = freshUntil === Infinity ? Infinity : freshUntil + safeStale;

    const cleanTags = new Set(
      Array.isArray(tags)
        ? tags.map(t => String(t ?? '').trim()).filter(Boolean)
        : [],
    );

    shard.set(k, {
      value,
      freshUntil,
      staleUntil,
      tags: cleanTags,
    });
    this.#totalSize += 1;
    this.#attachTags(k, cleanTags);
  }

  delete(key) {
    const k = String(key);
    return this.#deleteFromShard(this.#shardFor(k), k);
  }

  invalidateTag(tag) {
    const cleanTag = String(tag ?? '').trim();
    if (!cleanTag) return 0;
    const keys = this.#tagIndex.get(cleanTag);
    if (!keys || keys.size === 0) return 0;
    const targets = [...keys];
    let removed = 0;
    for (const k of targets) {
      if (this.delete(k)) {
        removed += 1;
      }
    }
    this.#tagIndex.delete(cleanTag);
    return removed;
  }

  clear() {
    for (const shard of this.#shardMaps) {
      shard.clear();
    }
    this.#tagIndex.clear();
    this.#totalSize = 0;
  }
}

export class RespProtocolError extends Error {
  constructor(message, code = 'VALKEY_RESP_ERROR') {
    super(message);
    this.name = 'RespProtocolError';
    this.code = code;
  }
}

/**
 * Encodes a command array into RESP2/RESP3 bulk-string wire format using exact byte lengths.
 */
export function encodeRespCommand(args) {
  if (!Array.isArray(args) || args.length === 0) {
    throw new TypeError('encodeRespCommand requires a non-empty array');
  }
  const chunks = [Buffer.from(`*${args.length}\r\n`, 'ascii')];
  for (const arg of args) {
    const payload = Buffer.isBuffer(arg)
      ? arg
      : arg instanceof Uint8Array
        ? Buffer.from(arg)
        : Buffer.from(String(arg ?? ''), 'utf8');
    chunks.push(Buffer.from(`$${Buffer.byteLength(payload)}\r\n`, 'ascii'));
    chunks.push(payload);
    chunks.push(Buffer.from('\r\n', 'ascii'));
  }
  return Buffer.concat(chunks);
}

/**
 * Incremental binary-safe RESP2/RESP3 parser.
 */
export class RespParser {
  #buffer = Buffer.alloc(0);

  feed(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (buf.length === 0) return [];
    this.#buffer = this.#buffer.length === 0 ? buf : Buffer.concat([this.#buffer, buf]);
    const messages = [];
    while (this.#buffer.length > 0) {
      const parsed = this.#tryParseAt(0);
      if (!parsed) break;
      messages.push(parsed.frame);
      this.#buffer = parsed.nextOffset === this.#buffer.length
        ? Buffer.alloc(0)
        : this.#buffer.subarray(parsed.nextOffset);
    }
    return messages;
  }

  reset() {
    this.#buffer = Buffer.alloc(0);
  }

  #readLine(offset) {
    const idx = this.#buffer.indexOf('\r\n', offset, 'ascii');
    if (idx === -1) return null;
    return {
      line: this.#buffer.toString('utf8', offset, idx),
      nextOffset: idx + 2,
    };
  }

  #tryParseAt(offset) {
    if (offset >= this.#buffer.length) return null;
    const prefix = String.fromCharCode(this.#buffer[offset]);

    if (prefix === '+' || prefix === '-' || prefix === ':' || prefix === '#' || prefix === ',' || prefix === '(') {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const { line, nextOffset } = lineRes;
      if (prefix === '+') {
        return { frame: { kind: 'reply', value: line }, nextOffset };
      }
      if (prefix === '-') {
        return { frame: { kind: 'error', error: new RespProtocolError(line) }, nextOffset };
      }
      if (prefix === ':') {
        const n = Number(line);
        return { frame: { kind: 'reply', value: Number.isSafeInteger(n) ? n : BigInt(line) }, nextOffset };
      }
      if (prefix === '#') {
        return { frame: { kind: 'reply', value: line === 't' }, nextOffset };
      }
      if (prefix === ',') {
        if (line === 'inf') return { frame: { kind: 'reply', value: Infinity }, nextOffset };
        if (line === '-inf') return { frame: { kind: 'reply', value: -Infinity }, nextOffset };
        if (line === 'nan') return { frame: { kind: 'reply', value: Number.NaN }, nextOffset };
        return { frame: { kind: 'reply', value: Number(line) }, nextOffset };
      }
      // '(' RESP3 BigNumber
      return { frame: { kind: 'reply', value: BigInt(line) }, nextOffset };
    }

    if (prefix === '_') {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      return { frame: { kind: 'reply', value: null }, nextOffset: lineRes.nextOffset };
    }

    if (prefix === '$' || prefix === '!' || prefix === '=') {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const len = Number.parseInt(lineRes.line, 10);
      if (!Number.isFinite(len)) {
        throw new RespProtocolError(`Invalid RESP bulk length: ${lineRes.line}`);
      }
      if (len < 0) {
        return { frame: { kind: 'reply', value: null }, nextOffset: lineRes.nextOffset };
      }
      const endOffset = lineRes.nextOffset + len;
      if (this.#buffer.length < endOffset + 2) return null;
      const raw = this.#buffer.subarray(lineRes.nextOffset, endOffset);
      const text = raw.toString('utf8');
      const nextOffset = endOffset + 2;
      if (prefix === '!') {
        return { frame: { kind: 'error', error: new RespProtocolError(text) }, nextOffset };
      }
      if (prefix === '=') {
        return { frame: { kind: 'reply', value: text.length >= 4 && text[3] === ':' ? text.slice(4) : text }, nextOffset };
      }
      return { frame: { kind: 'reply', value: text }, nextOffset };
    }

    if (prefix === '*' || prefix === '~' || prefix === '>') {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const count = Number.parseInt(lineRes.line, 10);
      if (!Number.isFinite(count)) {
        throw new RespProtocolError(`Invalid RESP aggregate length: ${lineRes.line}`);
      }
      if (count < 0) {
        return { frame: { kind: 'reply', value: null }, nextOffset: lineRes.nextOffset };
      }
      const items = [];
      let cursor = lineRes.nextOffset;
      for (let i = 0; i < count; i += 1) {
        const elem = this.#tryParseAt(cursor);
        if (!elem) return null;
        items.push(elem.frame.kind === 'error' ? elem.frame.error : elem.frame.value);
        cursor = elem.nextOffset;
      }
      if (prefix === '>') {
        return { frame: { kind: 'push', value: items }, nextOffset: cursor };
      }
      return { frame: { kind: 'reply', value: items }, nextOffset: cursor };
    }

    if (prefix === '%') {
      const lineRes = this.#readLine(offset + 1);
      if (!lineRes) return null;
      const pairCount = Number.parseInt(lineRes.line, 10);
      if (!Number.isFinite(pairCount) || pairCount < 0) {
        throw new RespProtocolError(`Invalid RESP map length: ${lineRes.line}`);
      }
      const obj = {};
      let cursor = lineRes.nextOffset;
      for (let i = 0; i < pairCount; i += 1) {
        const k = this.#tryParseAt(cursor);
        if (!k) return null;
        cursor = k.nextOffset;
        const v = this.#tryParseAt(cursor);
        if (!v) return null;
        cursor = v.nextOffset;
        obj[String(k.frame.value)] = v.frame.kind === 'error' ? v.frame.error : v.frame.value;
      }
      return { frame: { kind: 'reply', value: obj }, nextOffset: cursor };
    }

    throw new RespProtocolError(`Unsupported RESP prefix "${prefix}"`);
  }
}

export function parseValkeyUrl(rawUrl, { env = process.env } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('INVALID_VALKEY_URL');
  }
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('UNSUPPORTED_VALKEY_SCHEME');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!host) {
    throw new Error('INVALID_VALKEY_HOST');
  }
  const useTls = parsed.protocol === 'rediss:';
  if (isNonLocalRuntimeMode(env) && !useTls && !isLoopbackHostname(host)) {
    throw new Error('VALKEY_TLS_REQUIRED');
  }
  const port = parsed.port ? Number(parsed.port) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('INVALID_VALKEY_PORT');
  }
  const dbText = parsed.pathname.replace(/^\/+/, '');
  const db = dbText ? Number(dbText) : 0;
  if (!Number.isInteger(db) || db < 0) {
    throw new Error('INVALID_VALKEY_DB');
  }
  return {
    host,
    port,
    tls: useTls,
    username: parsed.username ? decodeURIComponent(parsed.username) : '',
    password: parsed.password ? decodeURIComponent(parsed.password) : '',
    db,
  };
}

/**
 * Clean-room RESP2/RESP3 TCP/TLS client with timeouts, reconnect backoff,
 * and immediate pending-waiter rejection on socket drop.
 */
export function createRespClient({
  url,
  host,
  port = 6379,
  username = '',
  password = '',
  db = 0,
  tls: tlsOption = false,
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
  reconnectBaseMs = 100,
  reconnectMaxMs = 5_000,
  autoReconnect = true,
  env = process.env,
  onPush = null,
  onReconnect = null,
  onError = null,
  subscribeMode = false,
} = {}) {
  let connCfg;
  if (url) {
    connCfg = parseValkeyUrl(url, { env });
  } else {
    if (!host) throw new Error('VALKEY_URL_OR_HOST_REQUIRED');
    const useTls = Boolean(tlsOption);
    if (isNonLocalRuntimeMode(env) && !useTls && !isLoopbackHostname(host)) {
      throw new Error('VALKEY_TLS_REQUIRED');
    }
    connCfg = {
      host: String(host),
      port: Number(port),
      tls: useTls,
      username: String(username || ''),
      password: String(password || ''),
      db: Number(db || 0),
    };
  }

  let socket = null;
  let parser = new RespParser();
  let connected = false;
  let closed = false;
  let connectPromise = null;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  const pendingWaiters = [];

  function rejectAllWaiters(err) {
    while (pendingWaiters.length > 0) {
      const waiter = pendingWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  function destroySocket(err) {
    connected = false;
    const active = socket;
    socket = null;
    parser.reset();
    if (active) {
      active.removeAllListeners();
      try {
        active.destroy();
      } catch {
        // Ignore socket destroy failures.
      }
    }
    rejectAllWaiters(err);
  }

  function scheduleReconnect() {
    if (closed || !autoReconnect || reconnectTimer) return;
    reconnectAttempt += 1;
    const delayMs = computeBackoffDelayMs({
      attempt: reconnectAttempt,
      baseDelayMs: reconnectBaseMs,
      maxDelayMs: reconnectMaxMs,
      jitterRatio: 0.25,
    });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed) return;
      connect()
        .then(async () => {
          if (typeof onReconnect === 'function') {
            await onReconnect();
          }
        })
        .catch((err) => {
          if (typeof onError === 'function') {
            onError(err);
          }
          if (!closed && autoReconnect) {
            scheduleReconnect();
          }
        });
    }, delayMs);
    reconnectTimer.unref?.();
  }

  function sendRawCommandOnSocket(activeSocket, args, timeoutMs = commandTimeoutMs) {
    return new Promise((resolve, reject) => {
      if (!activeSocket || activeSocket.destroyed) {
        const err = new Error('VALKEY_SOCKET_NOT_CONNECTED');
        err.code = 'ECONNRESET';
        err.transient = true;
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        const idx = pendingWaiters.findIndex(w => w.timer === timer);
        if (idx !== -1) pendingWaiters.splice(idx, 1);
        const timeoutErr = new Error(`Valkey command timed out after ${timeoutMs}ms`);
        timeoutErr.code = 'ETIMEDOUT';
        timeoutErr.transient = true;
        // Destroy socket to avoid protocol stream desynchronization on late replies.
        destroySocket(timeoutErr);
        scheduleReconnect();
        reject(timeoutErr);
      }, timeoutMs);
      timer.unref?.();

      pendingWaiters.push({ resolve, reject, timer });
      try {
        activeSocket.write(encodeRespCommand(args));
      } catch (writeErr) {
        const idx = pendingWaiters.findIndex(w => w.timer === timer);
        if (idx !== -1) pendingWaiters.splice(idx, 1);
        clearTimeout(timer);
        reject(writeErr);
      }
    });
  }

  function isPubSubPushArray(value) {
    if (!subscribeMode || !Array.isArray(value) || value.length === 0) return false;
    const kind = String(value[0] || '').toLowerCase();
    return kind === 'message' || kind === 'pmessage' || kind === 'smessage';
  }

  async function connect() {
    if (closed) {
      throw new Error('VALKEY_CLIENT_CLOSED');
    }
    if (connected && socket && !socket.destroyed) {
      return;
    }
    if (connectPromise) {
      return await connectPromise;
    }

    connectPromise = (async () => {
      const sock = await new Promise((resolve, reject) => {
        let settled = false;
        const s = connCfg.tls
          ? tls.connect({
              host: connCfg.host,
              port: connCfg.port,
              servername: net.isIP(connCfg.host) ? undefined : connCfg.host,
              rejectUnauthorized: typeof tlsOption === 'object' && tlsOption !== null && tlsOption.rejectUnauthorized !== undefined
                ? Boolean(tlsOption.rejectUnauthorized)
                : true,
            })
          : net.createConnection({ host: connCfg.host, port: connCfg.port });

        const connectTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          s.destroy();
          const err = new Error(`Valkey connect timeout after ${connectTimeoutMs}ms`);
          err.code = 'ETIMEDOUT';
          err.transient = true;
          reject(err);
        }, connectTimeoutMs);
        connectTimer.unref?.();

        const readyEvent = connCfg.tls ? 'secureConnect' : 'connect';
        s.once(readyEvent, () => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          resolve(s);
        });
        s.once('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          s.destroy();
          reject(err);
        });
      });

      socket = sock;
      parser = new RespParser();

      sock.on('data', (chunk) => {
        let frames;
        try {
          frames = parser.feed(chunk);
        } catch (parseErr) {
          destroySocket(parseErr);
          scheduleReconnect();
          return;
        }
        for (const frame of frames) {
          if (frame.kind === 'push' || (frame.kind === 'reply' && isPubSubPushArray(frame.value))) {
            if (typeof onPush === 'function') {
              try {
                onPush(frame.value);
              } catch {
                // Ignore push handler errors.
              }
            }
            continue;
          }
          const waiter = pendingWaiters.shift();
          if (!waiter) continue;
          clearTimeout(waiter.timer);
          if (frame.kind === 'error') {
            waiter.reject(frame.error);
          } else {
            waiter.resolve(frame.value);
          }
        }
      });

      const handleDisconnect = (err) => {
        const dropErr = err instanceof Error ? err : new Error('Valkey connection closed');
        if (!dropErr.code) dropErr.code = 'ECONNRESET';
        dropErr.transient = true;
        destroySocket(dropErr);
        if (typeof onError === 'function') {
          onError(dropErr);
        }
        scheduleReconnect();
      };

      sock.on('error', handleDisconnect);
      sock.on('close', () => {
        handleDisconnect(new Error('Valkey socket closed'));
      });

      try {
        if (connCfg.password) {
          const authArgs = connCfg.username
            ? ['AUTH', connCfg.username, connCfg.password]
            : ['AUTH', connCfg.password];
          await sendRawCommandOnSocket(sock, authArgs, commandTimeoutMs);
        }
        if (connCfg.db > 0) {
          await sendRawCommandOnSocket(sock, ['SELECT', String(connCfg.db)], commandTimeoutMs);
        }
      } catch (err) {
        destroySocket(err);
        throw err;
      }

      connected = true;
      reconnectAttempt = 0;
    })().finally(() => {
      connectPromise = null;
    });

    return await connectPromise;
  }

  async function sendCommand(args, timeoutMs = commandTimeoutMs) {
    await connect();
    return await sendRawCommandOnSocket(socket, args, timeoutMs);
  }

  async function close() {
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const err = new Error('Valkey client closed');
    err.code = 'VALKEY_CLIENT_CLOSED';
    destroySocket(err);
  }

  return {
    get connected() {
      return connected && Boolean(socket && !socket.destroyed);
    },
    connect,
    sendCommand,
    ping() {
      return sendCommand(['PING']);
    },
    evalScript(script, keys = [], args = []) {
      return sendCommand(['EVAL', script, String(keys.length), ...keys, ...args]);
    },
    close,
  };
}

const LUA_LEASE_RELEASE = `
-- manfund:lease_release
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
else
  return 0
end
`.trim();

const LUA_LEASE_RENEW = `
-- manfund:lease_renew
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
else
  return 0
end
`.trim();

const LUA_TENANT_QUOTA = `
-- manfund:tenant_quota
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
local inc = tonumber(ARGV[1])
local lim = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
if cur + inc > lim then
  local rem = redis.call('TTL', KEYS[1])
  if rem < 0 then rem = ttl end
  return {0, cur, rem}
end
local nxt = redis.call('INCRBY', KEYS[1], inc)
if nxt == inc or redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ttl)
end
local rem = redis.call('TTL', KEYS[1])
if rem < 0 then rem = ttl end
return {1, nxt, rem}
`.trim();

const LUA_SLIDING_WINDOW = `
-- manfund:sliding_window
local now_ms = tonumber(ARGV[1])
local win_ms = tonumber(ARGV[2])
local lim = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now_ms - win_ms
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
local count = redis.call('ZCARD', KEYS[1])
if count >= lim then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  local retry = 1
  if oldest[2] then
    retry = math.max(1, math.ceil((tonumber(oldest[2]) + win_ms - now_ms) / 1000))
  end
  return {0, 0, retry}
end
redis.call('ZADD', KEYS[1], now_ms, member)
redis.call('PEXPIRE', KEYS[1], win_ms)
return {1, math.max(0, lim - count - 1), 0}
`.trim();

/**
 * Unified optional-Valkey cache, distributed lease, quota, sliding-window rate-limit,
 * and Pub/Sub adapter with automatic graceful fallback to L1 / PostgreSQL.
 */
export function createValkeyCacheClient({
  url,
  env = process.env,
  l1MaxEntries = DEFAULT_L1_MAX_ENTRIES,
  l1Shards = DEFAULT_L1_SHARDS,
  commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  breakerOptions = {},
  keyPrefix = 'mf:',
  pgPool = null,
  logger = null,
  now = Date.now,
  random = Math.random,
  respClientFactory = createRespClient,
} = {}) {
  const effectiveUrl = typeof url === 'string'
    ? url.trim()
    : (typeof env?.VALKEY_URL === 'string' ? env.VALKEY_URL.trim() : '');

  if (effectiveUrl) {
    // Enforce non-local TLS check eagerly on creation.
    parseValkeyUrl(effectiveUrl, { env });
  }

  const l1 = new StripedLruCache({
    shards: l1Shards,
    maxEntries: l1MaxEntries,
    now,
  });

  const respClient = effectiveUrl
    ? respClientFactory({
        url: effectiveUrl,
        env,
        commandTimeoutMs,
        connectTimeoutMs,
        onError: (err) => {
          logger?.log?.('warn', 'valkey.socket_error', { error: err?.message || 'VALKEY_ERROR' });
        },
      })
    : null;

  const breaker = respClient
    ? createCircuitBreaker({
        name: 'valkey-l2',
        timeoutMs: commandTimeoutMs + 250,
        resetTimeoutMs: 10_000,
        failureThreshold: 3,
        volumeThreshold: 3,
        errorThresholdPercentage: 50,
        now,
        ...breakerOptions,
      })
    : null;

  const inFlight = new Map();
  const localLocks = new Map();
  const localQuotas = new Map();
  const localWindows = new Map();
  let memberSeq = 0;

  function prefixed(key) {
    return `${keyPrefix}${String(key)}`;
  }

  async function runL2(fn) {
    if (!respClient || !breaker) return { ok: false, value: undefined };
    try {
      const value = await breaker.execute(fn);
      return { ok: true, value };
    } catch (err) {
      logger?.log?.('warn', 'valkey.l2_fallback', {
        error: err instanceof Error ? err.message : 'VALKEY_FALLBACK',
        code: err?.code,
      });
      return { ok: false, value: undefined };
    }
  }

  async function setWithMeta(key, value, { ttlMs = 30_000, raceConditionTtlMs = 0, jitterRatio = 0, tags = [] } = {}) {
    const effectiveTtlMs = computeJitteredTtlMs(ttlMs, jitterRatio, random);
    if (effectiveTtlMs <= 0) return;

    l1.set(key, value, {
      ttlMs: effectiveTtlMs,
      staleTtlMs: raceConditionTtlMs,
      tags,
    });

    const payload = JSON.stringify({
      v: value,
      freshUntil: now() + effectiveTtlMs,
    });
    const l2TtlMs = effectiveTtlMs + Math.max(0, raceConditionTtlMs);
    const cacheKey = prefixed(`cache:${key}`);
    await runL2(async () => {
      await respClient.sendCommand(['SET', cacheKey, payload, 'PX', String(l2TtlMs)]);
      if (Array.isArray(tags) && tags.length > 0) {
        for (const rawTag of tags) {
          const cleanTag = String(rawTag ?? '').trim();
          if (!cleanTag) continue;
          const tagKey = prefixed(`tag:${cleanTag}`);
          await respClient.sendCommand(['SADD', tagKey, cacheKey]);
          await respClient.sendCommand(['PEXPIRE', tagKey, String(l2TtlMs)]);
        }
      }
    });
  }

  async function get(key) {
    const l1Hit = l1.get(key);
    if (l1Hit !== undefined) return l1Hit;

    const l2Res = await runL2(() => respClient.sendCommand(['GET', prefixed(`cache:${key}`)]));
    if (!l2Res.ok || typeof l2Res.value !== 'string') return undefined;

    try {
      const parsed = JSON.parse(l2Res.value);
      const remainingMs = typeof parsed.freshUntil === 'number' ? parsed.freshUntil - now() : 30_000;
      if (remainingMs <= 0) return undefined;
      l1.set(key, parsed.v, { ttlMs: remainingMs });
      return parsed.v;
    } catch {
      return undefined;
    }
  }

  async function set(key, value, opts = {}) {
    await setWithMeta(key, value, opts);
  }

  async function del(key) {
    l1.delete(key);
    await runL2(() => respClient.sendCommand(['DEL', prefixed(`cache:${key}`)]));
  }

  async function invalidateTag(tag) {
    l1.invalidateTag(tag);
    const cleanTag = String(tag ?? '').trim();
    if (!cleanTag) return;
    await runL2(async () => {
      const tagKey = prefixed(`tag:${cleanTag}`);
      const members = await respClient.sendCommand(['SMEMBERS', tagKey]);
      if (Array.isArray(members) && members.length > 0) {
        await respClient.sendCommand(['DEL', ...members, tagKey]);
      } else {
        await respClient.sendCommand(['DEL', tagKey]);
      }
    });
  }

  async function getOrSet(
    key,
    loader,
    { ttlMs = 30_000, raceConditionTtlMs = 5_000, jitterRatio = 0.15, tags = [] } = {},
  ) {
    if (typeof loader !== 'function') {
      throw new TypeError('getOrSet requires a loader function');
    }

    const l1Entry = l1.getEntry(key, { allowStale: true });
    if (l1Entry) {
      if (!l1Entry.stale) {
        return l1Entry.value;
      }
      if (inFlight.has(key)) {
        // Forem race_condition_ttl: serve stale value while leader refreshes in-flight.
        return l1Entry.value;
      }
    }

    if (inFlight.has(key)) {
      return await inFlight.get(key);
    }

    const promise = (async () => {
      // Check L2 on L1 miss or local stale hit before calling loader()
      if (!l1Entry || l1Entry.stale) {
        const l2Res = await runL2(() => respClient.sendCommand(['GET', prefixed(`cache:${key}`)]));
        if (l2Res.ok && typeof l2Res.value === 'string') {
          try {
            const parsed = JSON.parse(l2Res.value);
            const remainingMs = typeof parsed.freshUntil === 'number' ? parsed.freshUntil - now() : 0;
            if (remainingMs > 0) {
              l1.set(key, parsed.v, { ttlMs: remainingMs, staleTtlMs: raceConditionTtlMs, tags });
              return parsed.v;
            }
          } catch {
            // Fall through to loader on corrupt payload.
          }
        }
      }

      const freshValue = await loader();
      await setWithMeta(key, freshValue, {
        ttlMs,
        raceConditionTtlMs,
        jitterRatio,
        tags,
      });
      return freshValue;
    })().finally(() => {
      inFlight.delete(key);
    });

    inFlight.set(key, promise);
    return await promise;
  }

  async function acquireLease(name, { ttlMs = 30_000, pgPool: overridePgPool = pgPool } = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('LEASE_NAME_REQUIRED');
    const safeTtlMs = Number.isFinite(ttlMs) ? Math.max(100, Math.trunc(ttlMs)) : 30_000;
    const token = randomUUID();

    if (respClient && breaker && breaker.state !== 'OPEN') {
      const lockKey = prefixed(`lock:${cleanName}`);
      const l2Res = await runL2(() =>
        respClient.sendCommand(['SET', lockKey, token, 'NX', 'PX', String(safeTtlMs)]),
      );
      if (l2Res.ok) {
        if (l2Res.value !== 'OK') {
          return {
            acquired: false,
            backend: 'valkey',
            token: null,
            renew: async () => false,
            release: async () => false,
          };
        }
        let released = false;
        return {
          acquired: true,
          backend: 'valkey',
          token,
          async renew(nextTtlMs = safeTtlMs) {
            if (released) return false;
            const res = await runL2(() =>
              respClient.evalScript(LUA_LEASE_RENEW, [lockKey], [token, String(Math.max(100, Math.trunc(nextTtlMs)))]),
            );
            return res.ok && Number(res.value) === 1;
          },
          async release() {
            if (released) return false;
            released = true;
            const res = await runL2(() =>
              respClient.evalScript(LUA_LEASE_RELEASE, [lockKey], [token]),
            );
            return res.ok && Number(res.value) === 1;
          },
        };
      }
    }

    if (overridePgPool && typeof overridePgPool.connect === 'function') {
      let client = null;
      try {
        client = await overridePgPool.connect();
        const res = await client.query(
          'SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended($1, 99117)) AS acquired',
          [cleanName],
        );
        const acquired = Boolean(res?.rows?.[0]?.acquired);
        if (!acquired) {
          client.release();
          return {
            acquired: false,
            backend: 'pg',
            token: null,
            renew: async () => false,
            release: async () => false,
          };
        }
        let released = false;
        return {
          acquired: true,
          backend: 'pg',
          token,
          async renew() {
            return !released;
          },
          async release() {
            if (released) return false;
            released = true;
            let discard = false;
            let unlocked = false;
            try {
              const unlockRes = await client.query(
                'SELECT pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended($1, 99117)) AS unlocked',
                [cleanName],
              );
              unlocked = unlockRes?.rows?.[0]?.unlocked !== false;
            } catch (err) {
              discard = true;
              logger?.log?.('error', 'valkey.pg_advisory_unlock_failed', {
                lease: cleanName,
                error: err instanceof Error ? err.message : 'UNLOCK_FAILED',
              });
            } finally {
              client.release(discard);
            }
            return unlocked && !discard;
          },
        };
      } catch (err) {
        if (client) {
          try {
            client.release(true);
          } catch {
            // Ignore release cleanup error.
          }
        }
        logger?.log?.('warn', 'valkey.pg_lease_fallback', {
          lease: cleanName,
          error: err instanceof Error ? err.message : 'PG_LEASE_ERROR',
        });
      }
    }

    // In-process fallback when neither Valkey nor PG pool is available.
    const current = now();
    for (const [k, entry] of localLocks.entries()) {
      if (entry.expiresAt <= current) {
        localLocks.delete(k);
      }
    }
    const existing = localLocks.get(cleanName);
    if (existing && existing.expiresAt > current) {
      return {
        acquired: false,
        backend: 'memory',
        token: null,
        renew: async () => false,
        release: async () => false,
      };
    }
    const lockRecord = { token, expiresAt: current + safeTtlMs };
    localLocks.set(cleanName, lockRecord);
    let released = false;
    return {
      acquired: true,
      backend: 'memory',
      token,
      async renew(nextTtlMs = safeTtlMs) {
        if (released) return false;
        const cur = localLocks.get(cleanName);
        if (!cur || cur.token !== token) return false;
        cur.expiresAt = now() + Math.max(100, Math.trunc(nextTtlMs));
        return true;
      },
      async release() {
        if (released) return false;
        released = true;
        const cur = localLocks.get(cleanName);
        if (cur && cur.token === token) {
          localLocks.delete(cleanName);
          return true;
        }
        return false;
      },
    };
  }

  async function withDistributedLease(name, fn, opts = {}) {
    if (typeof fn !== 'function') {
      throw new TypeError('withDistributedLease requires a function');
    }
    const lease = await acquireLease(name, opts);
    if (!lease.acquired) {
      const err = new Error(`Distributed lease "${name}" not acquired`);
      err.code = 'LEASE_NOT_ACQUIRED';
      throw err;
    }
    try {
      return await fn(lease);
    } finally {
      await lease.release();
    }
  }

  async function checkTenantQuota({
    tenantId,
    resource,
    increment = 1,
    limit,
    windowSeconds = 86_400,
    pgPool: overridePgPool = pgPool,
  } = {}) {
    const cleanTenant = String(tenantId || '').trim();
    const cleanResource = String(resource || '').trim();
    if (!cleanTenant || !cleanResource) {
      throw new Error('TENANT_QUOTA_KEY_REQUIRED');
    }
    const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 0;
    const safeInc = Number.isFinite(increment) ? Math.max(0, Math.trunc(increment)) : 1;
    const safeWinSec = Number.isFinite(windowSeconds) ? Math.max(1, Math.trunc(windowSeconds)) : 86_400;

    const currentMs = now();
    const winMs = safeWinSec * 1000;
    const bucketIdx = Math.floor(currentMs / winMs);
    const defaultReset = Math.max(1, Math.ceil(((bucketIdx + 1) * winMs - currentMs) / 1000));
    const quotaKey = prefixed(`quota:${cleanTenant}:${cleanResource}:${bucketIdx}`);

    const l2Res = await runL2(() =>
      respClient.evalScript(LUA_TENANT_QUOTA, [quotaKey], [String(safeInc), String(safeLimit), String(safeWinSec)]),
    );
    if (l2Res.ok && Array.isArray(l2Res.value) && l2Res.value.length >= 3) {
      const allowed = Number(l2Res.value[0]) === 1;
      const current = Number(l2Res.value[1]);
      const resetSeconds = Math.max(1, Number(l2Res.value[2]) || defaultReset);
      return {
        allowed,
        current,
        limit: safeLimit,
        remaining: Math.max(0, safeLimit - current),
        resetSeconds,
        backend: 'valkey',
      };
    }

    if (overridePgPool && typeof overridePgPool.query === 'function' && safeInc === 1) {
      try {
        const res = await overridePgPool.query(
          'SELECT mf_governance.check_rate_limit($1, $2, $3::int, $4::int) AS data',
          [`quota:${cleanResource}`, cleanTenant, safeLimit, safeWinSec],
        );
        const data = res?.rows?.[0]?.data;
        if (data && typeof data === 'object') {
          const allowed = Boolean(data.allowed);
          const remaining = Math.max(0, Number(data.remaining ?? 0));
          const current = Math.max(0, safeLimit - remaining);
          return {
            allowed,
            current,
            limit: safeLimit,
            remaining,
            resetSeconds: allowed ? defaultReset : Math.max(1, Number(data.retryAfterSeconds ?? defaultReset)),
            backend: 'pg',
          };
        }
      } catch {
        // Fall through to in-memory quota fallback.
      }
    }

    const memKey = `${cleanTenant}:${cleanResource}:${bucketIdx}`;
    for (const [k, entry] of localQuotas.entries()) {
      if (entry.expiresAt <= currentMs) {
        localQuotas.delete(k);
      }
    }
    const existing = localQuotas.get(memKey) || { count: 0, expiresAt: (bucketIdx + 1) * winMs };
    if (existing.count + safeInc > safeLimit) {
      return {
        allowed: false,
        current: existing.count,
        limit: safeLimit,
        remaining: Math.max(0, safeLimit - existing.count),
        resetSeconds: defaultReset,
        backend: 'memory',
      };
    }
    existing.count += safeInc;
    localQuotas.set(memKey, existing);
    return {
      allowed: true,
      current: existing.count,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - existing.count),
      resetSeconds: defaultReset,
      backend: 'memory',
    };
  }

  async function checkSlidingWindowRateLimit({
    bucket,
    subjectKey,
    limit,
    windowSeconds = 60,
    pgPool: overridePgPool = pgPool,
  } = {}) {
    const cleanBucket = String(bucket || '').trim();
    const cleanSubject = String(subjectKey || '').trim();
    if (!cleanBucket || !cleanSubject) {
      throw new Error('RATE_LIMIT_KEY_REQUIRED');
    }
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.trunc(limit)) : 60;
    const safeWinSec = Number.isFinite(windowSeconds) ? Math.max(1, Math.trunc(windowSeconds)) : 60;
    const currentMs = now();
    const winMs = safeWinSec * 1000;
    memberSeq = (memberSeq + 1) % 1_000_000;
    const member = `${currentMs}:${memberSeq}:${random().toString(36).slice(2, 8)}`;

    const l2Res = await runL2(() =>
      respClient.evalScript(
        LUA_SLIDING_WINDOW,
        [prefixed(`rl:${cleanBucket}:${cleanSubject}`)],
        [String(currentMs), String(winMs), String(safeLimit), member],
      ),
    );
    if (l2Res.ok && Array.isArray(l2Res.value) && l2Res.value.length >= 3) {
      return {
        allowed: Number(l2Res.value[0]) === 1,
        remaining: Math.max(0, Number(l2Res.value[1])),
        retryAfterSeconds: Math.max(0, Number(l2Res.value[2])),
        backend: 'valkey',
      };
    }

    if (overridePgPool && typeof overridePgPool.query === 'function') {
      try {
        const res = await overridePgPool.query(
          'SELECT mf_governance.check_rate_limit($1, $2, $3::int, $4::int) AS data',
          [cleanBucket, cleanSubject, safeLimit, safeWinSec],
        );
        const data = res?.rows?.[0]?.data;
        if (data && typeof data === 'object') {
          return {
            allowed: Boolean(data.allowed),
            remaining: Math.max(0, Number(data.remaining ?? 0)),
            retryAfterSeconds: Math.max(0, Number(data.retryAfterSeconds ?? 0)),
            backend: 'pg',
          };
        }
      } catch {
        // Fall through to in-memory sliding window.
      }
    }

    const memKey = `${cleanBucket}:${cleanSubject}`;
    for (const [k, entry] of localWindows.entries()) {
      const entryCutoff = currentMs - entry.winMs;
      const activeHits = entry.hits.filter(ts => ts > entryCutoff);
      if (activeHits.length === 0) {
        localWindows.delete(k);
      } else if (activeHits.length !== entry.hits.length) {
        entry.hits = activeHits;
      }
    }
    const cutoff = currentMs - winMs;
    const prevEntry = localWindows.get(memKey);
    const hits = prevEntry ? prevEntry.hits.filter(ts => ts > cutoff) : [];
    if (hits.length >= safeLimit) {
      localWindows.set(memKey, { hits, winMs });
      const retryAfterSeconds = Math.max(1, Math.ceil((hits[0] + winMs - currentMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        backend: 'memory',
      };
    }
    hits.push(currentMs);
    localWindows.set(memKey, { hits, winMs });
    return {
      allowed: true,
      remaining: Math.max(0, safeLimit - hits.length),
      retryAfterSeconds: 0,
      backend: 'memory',
    };
  }

  function createPubSubAdapter() {
    const subscriptions = new Map();
    let pubClient = null;
    let subClient = null;
    let adapterClosed = false;

    function dispatchMessage(channel, payload) {
      const handlers = subscriptions.get(channel);
      if (!handlers || handlers.size === 0) return;
      for (const handler of [...handlers]) {
        try {
          handler(payload, channel);
        } catch (err) {
          logger?.log?.('error', 'valkey.pubsub_handler_error', {
            channel,
            error: err instanceof Error ? err.message : 'HANDLER_ERROR',
          });
        }
      }
    }

    function ensureClients() {
      if (!effectiveUrl || adapterClosed) return false;
      if (!pubClient) {
        pubClient = respClientFactory({
          url: effectiveUrl,
          env,
          commandTimeoutMs,
          connectTimeoutMs,
          onError: (err) => {
            logger?.log?.('warn', 'valkey.pubsub_pub_error', { error: err?.message || 'PUB_ERROR' });
          },
        });
      }
      if (!subClient) {
        subClient = respClientFactory({
          url: effectiveUrl,
          env,
          commandTimeoutMs,
          connectTimeoutMs,
          subscribeMode: true,
          onPush: (frame) => {
            if (!Array.isArray(frame)) return;
            const kind = String(frame[0] || '').toLowerCase();
            if ((kind === 'message' || kind === 'smessage') && frame.length >= 3) {
              dispatchMessage(String(frame[1]), frame[2]);
            } else if (kind === 'pmessage' && frame.length >= 4) {
              dispatchMessage(String(frame[2]), frame[3]);
            }
          },
          onReconnect: async () => {
            const channels = [...subscriptions.keys()];
            if (channels.length > 0 && subClient) {
              for (const ch of channels) {
                await subClient.sendCommand(['SUBSCRIBE', ch]);
              }
            }
          },
          onError: (err) => {
            logger?.log?.('warn', 'valkey.pubsub_sub_error', { error: err?.message || 'SUB_ERROR' });
          },
        });
      }
      return true;
    }

    return {
      get backend() {
        return effectiveUrl ? 'valkey' : 'memory';
      },
      get connected() {
        return Boolean(effectiveUrl && pubClient?.connected && subClient?.connected);
      },
      getSubscribedChannels() {
        return [...subscriptions.keys()];
      },
      async publish(channel, message) {
        const cleanChannel = String(channel || '').trim();
        if (!cleanChannel) throw new Error('PUBSUB_CHANNEL_REQUIRED');
        const payload = typeof message === 'string' ? message : JSON.stringify(message);
        if (ensureClients()) {
          try {
            const delivered = await pubClient.sendCommand(['PUBLISH', cleanChannel, payload]);
            return { delivered: Number(delivered) || 0, backend: 'valkey' };
          } catch (err) {
            logger?.log?.('warn', 'valkey.pubsub_publish_fallback', {
              channel: cleanChannel,
              error: err instanceof Error ? err.message : 'PUBLISH_ERROR',
            });
          }
        }
        dispatchMessage(cleanChannel, payload);
        return { delivered: subscriptions.get(cleanChannel)?.size ?? 0, backend: 'memory' };
      },
      async subscribe(channel, handler) {
        const cleanChannel = String(channel || '').trim();
        if (!cleanChannel) throw new Error('PUBSUB_CHANNEL_REQUIRED');
        if (typeof handler !== 'function') throw new TypeError('subscribe requires a handler');
        let set = subscriptions.get(cleanChannel);
        const isNewChannel = !set;
        if (!set) {
          set = new Set();
          subscriptions.set(cleanChannel, set);
        }
        set.add(handler);
        if (isNewChannel && ensureClients()) {
          try {
            await subClient.sendCommand(['SUBSCRIBE', cleanChannel]);
          } catch (err) {
            logger?.log?.('warn', 'valkey.pubsub_subscribe_fallback', {
              channel: cleanChannel,
              error: err instanceof Error ? err.message : 'SUBSCRIBE_ERROR',
            });
          }
        }
        return () => unsubscribe(cleanChannel, handler);
      },
      async unsubscribe(channel, handler) {
        return await unsubscribe(channel, handler);
      },
      async close() {
        adapterClosed = true;
        subscriptions.clear();
        await Promise.allSettled([
          pubClient?.close?.(),
          subClient?.close?.(),
        ]);
        pubClient = null;
        subClient = null;
      },
    };

    async function unsubscribe(channel, handler) {
      const cleanChannel = String(channel || '').trim();
      if (!cleanChannel) return;
      const set = subscriptions.get(cleanChannel);
      if (!set) return;
      if (typeof handler === 'function') {
        set.delete(handler);
      } else {
        set.clear();
      }
      if (set.size === 0) {
        subscriptions.delete(cleanChannel);
        if (subClient && subClient.connected) {
          try {
            await subClient.sendCommand(['UNSUBSCRIBE', cleanChannel]);
          } catch {
            // Ignore unsubscribe socket errors on teardown.
          }
        }
      }
    }
  }

  async function close() {
    inFlight.clear();
    localLocks.clear();
    localQuotas.clear();
    localWindows.clear();
    l1.clear();
    await respClient?.close?.();
  }

  const client = {
    get hasValkey() {
      return Boolean(respClient);
    },
    get circuitState() {
      return breaker ? breaker.state : 'DISABLED';
    },
    l1,
    get,
    set,
    del,
    invalidateTag,
    getOrSet,
    acquireLease,
    withDistributedLease,
    checkTenantQuota,
    checkSlidingWindowRateLimit,
    createPubSubAdapter,
    close,
  };
  Object.defineProperty(client, Symbol.for('manfund.valkey.fallbackStats'), {
    enumerable: false,
    get() {
      return {
        localLocksSize: localLocks.size,
        localQuotasSize: localQuotas.size,
        localWindowsSize: localWindows.size,
      };
    },
  });
  return client;
}
