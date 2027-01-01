import { randomUUID } from 'node:crypto';
import { evaluateCustomFilters } from '../../../packages/platform/moderation-filters.mjs';
import { computeWebSocketAccept } from './ws-protocol.mjs';

export { computeWebSocketAccept };

const DEFAULT_DEAD_QUEUE_TTL_MS = 120_000;
const DEFAULT_MAX_INACTIVE_CONNS = 10_000;
const DEFAULT_PUBSUB_CHANNEL = 'mf:realtime:events';
const VALID_PRESENCE_STATUSES = new Set(['online', 'away', 'dnd', 'offline']);

/**
 * Fixed-capacity O(1) circular ring buffer.
 */
export class CircularRingBuffer {
  #buf;
  #head = 0;
  #size = 0;
  #capacity;

  constructor(capacity = 128) {
    const cap = Number.isFinite(capacity) ? Math.max(0, Math.trunc(capacity)) : 128;
    this.#capacity = cap;
    this.#buf = new Array(cap);
  }

  get capacity() {
    return this.#capacity;
  }

  get length() {
    return this.#size;
  }

  /**
   * Appends `item` in O(1) time. Returns the evicted oldest item if capacity was full.
   */
  push(item) {
    if (this.#capacity === 0) {
      return item;
    }
    if (this.#size < this.#capacity) {
      const tail = (this.#head + this.#size) % this.#capacity;
      this.#buf[tail] = item;
      this.#size += 1;
      return undefined;
    }
    const evicted = this.#buf[this.#head];
    this.#buf[this.#head] = item;
    this.#head = (this.#head + 1) % this.#capacity;
    return evicted;
  }

  /**
   * Removes and returns the oldest item in O(1) time.
   */
  shift() {
    if (this.#size === 0) return undefined;
    const item = this.#buf[this.#head];
    this.#buf[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.#capacity;
    this.#size -= 1;
    return item;
  }

  peekFirst() {
    return this.#size === 0 ? undefined : this.#buf[this.#head];
  }

  peekLast() {
    if (this.#size === 0) return undefined;
    return this.#buf[(this.#head + this.#size - 1) % this.#capacity];
  }

  at(index) {
    const idx = Math.trunc(index);
    if (idx < 0) {
      const pos = this.#size + idx;
      if (pos < 0 || pos >= this.#size) return undefined;
      return this.#buf[(this.#head + pos) % this.#capacity];
    }
    if (idx >= this.#size) return undefined;
    return this.#buf[(this.#head + idx) % this.#capacity];
  }

  clear() {
    this.#buf.fill(undefined);
    this.#head = 0;
    this.#size = 0;
  }

  *[Symbol.iterator]() {
    for (let i = 0; i < this.#size; i += 1) {
      yield this.#buf[(this.#head + i) % this.#capacity];
    }
  }

  toArray() {
    const out = new Array(this.#size);
    for (let i = 0; i < this.#size; i += 1) {
      out[i] = this.#buf[(this.#head + i) % this.#capacity];
    }
    return out;
  }
}

function extractFilterText(env) {
  const p = env.payload && typeof env.payload === 'object' ? env.payload : null;
  const parts = [
    p?.title,
    p?.body,
    p?.text,
    p?.summary,
    p?.previewText,
    env.previewText,
  ].filter(v => typeof v === 'string' && v.length > 0);
  return parts.join('\n');
}

function applySubscriberState(target, nextState = {}) {
  if (nextState.channels !== undefined) target.channels = new Set(nextState.channels);
  if (nextState.blockedIds !== undefined) target.blockedIds = new Set(nextState.blockedIds);
  if (nextState.mutedIds !== undefined) target.mutedIds = new Set(nextState.mutedIds);
  if (nextState.mutedThreads !== undefined) target.mutedThreads = new Set(nextState.mutedThreads);
  if (nextState.customFilters !== undefined) {
    target.customFilters = Array.isArray(nextState.customFilters) ? [...nextState.customFilters] : [];
  }
}

/**
 * Clean-room sharded real-time hub with O(1) circular ring-buffer resume queues,
 * bounded inactive connection cache, filter-before-emit, optional multi-node Pub/Sub
 * fan-out, batched graceful drain, and session revocation reaper.
 */
export class ShardedRealtimeHub {
  #reaperTimer = null;
  #reaping = false;
  #checkActiveSessions = null;
  #reaperOnError = null;
  #onPubSubError = null;
  #pubsubUnsub = null;
  #pubsubStartPromise = null;
  #pubsubSubscribed = false;
  #drainPromise = null;

  constructor({
    shardCount = 4,
    deadQueueSize = 128,
    deadQueueTtlMs = DEFAULT_DEAD_QUEUE_TTL_MS,
    maxInactiveConns = DEFAULT_MAX_INACTIVE_CONNS,
    nodeId = randomUUID(),
    pubsub = null,
    pubsubChannel = DEFAULT_PUBSUB_CHANNEL,
    onPubSubError = null,
  } = {}) {
    this.shardCount = shardCount;
    this.deadQueueSize = Number.isFinite(deadQueueSize) ? Math.max(0, Math.trunc(deadQueueSize)) : 128;
    this.deadQueueTtlMs = Number.isFinite(deadQueueTtlMs) ? Math.max(0, Number(deadQueueTtlMs)) : DEFAULT_DEAD_QUEUE_TTL_MS;
    this.maxInactiveConns = Number.isFinite(maxInactiveConns)
      ? Math.max(0, Math.trunc(maxInactiveConns))
      : DEFAULT_MAX_INACTIVE_CONNS;
    this.nodeId = String(nodeId || randomUUID());
    this.pubsub = pubsub ?? null;
    this.pubsubChannel = String(pubsubChannel || DEFAULT_PUBSUB_CHANNEL);
    this.#onPubSubError = typeof onPubSubError === 'function' ? onPubSubError : null;

    this.shards = Array.from({ length: shardCount }, () => new Map());
    this.inactiveConns = new Map();
    this.evictedInactiveConns = 0;
    this.seq = 0;
    this.deadQueue = new CircularRingBuffer(this.deadQueueSize);
    this.presence = new Map(); // accountId -> { status, customText, updatedAt }
    this.draining = false;

    if (this.pubsub && typeof this.pubsub.subscribe === 'function') {
      void this.startPubSub();
    }
  }

  get connectionCount() {
    let count = 0;
    for (const shard of this.shards) count += shard.size;
    return count;
  }

  get pubsubConnected() {
    if (!this.pubsub) return false;
    if (typeof this.pubsub.connected === 'boolean') {
      return this.pubsub.connected || (this.pubsub.backend === 'memory' && this.#pubsubSubscribed);
    }
    return this.#pubsubSubscribed;
  }

  async startPubSub() {
    if (!this.pubsub || typeof this.pubsub.subscribe !== 'function') {
      return false;
    }
    if (this.#pubsubSubscribed && this.#pubsubUnsub) {
      return true;
    }
    if (this.#pubsubStartPromise) {
      return await this.#pubsubStartPromise;
    }
    this.#pubsubStartPromise = (async () => {
      try {
        const unsub = await this.pubsub.subscribe(this.pubsubChannel, (rawMsg) => {
          this.handlePubSubMessage(rawMsg);
        });
        this.#pubsubUnsub = typeof unsub === 'function'
          ? unsub
          : () => this.pubsub.unsubscribe?.(this.pubsubChannel);
        this.#pubsubSubscribed = true;
        return true;
      } catch (err) {
        this.#onPubSubError?.(err);
        return false;
      } finally {
        this.#pubsubStartPromise = null;
      }
    })();
    return await this.#pubsubStartPromise;
  }

  async stopPubSub() {
    if (this.#pubsubStartPromise) {
      await this.#pubsubStartPromise;
    }
    this.#pubsubSubscribed = false;
    const unsub = this.#pubsubUnsub;
    this.#pubsubUnsub = null;
    if (typeof unsub === 'function') {
      try {
        await unsub();
      } catch (err) {
        this.#onPubSubError?.(err);
      }
    }
  }

  handlePubSubMessage(rawMsg) {
    let msg;
    try {
      msg = typeof rawMsg === 'string' ? JSON.parse(rawMsg) : rawMsg;
    } catch (err) {
      this.#onPubSubError?.(err);
      return { ignored: true, reason: 'INVALID_JSON' };
    }
    if (!msg || typeof msg !== 'object') {
      return { ignored: true, reason: 'INVALID_MESSAGE' };
    }
    if (msg.originNodeId && msg.originNodeId === this.nodeId) {
      return { ignored: true, reason: 'SELF_ORIGIN' };
    }
    const env = msg.envelope && typeof msg.envelope === 'object' ? msg.envelope : msg;
    if (!env || typeof env !== 'object' || !env.event) {
      return { ignored: true, reason: 'MISSING_EVENT' };
    }

    if (env.event === 'presence.updated' && env.payload && typeof env.payload === 'object') {
      const targetAccountId = env.payload.accountId ?? env.authorId;
      const status = env.payload.status;
      if (targetAccountId && VALID_PRESENCE_STATUSES.has(status)) {
        this.presence.set(targetAccountId, {
          status,
          customText: String(env.payload.customText ?? '').slice(0, 100),
          updatedAt: env.payload.updatedAt || env.emittedAt || new Date().toISOString(),
        });
      }
    }

    const res = this.publish(env, { replicate: false });
    return { ignored: false, ...res };
  }

  #shardIndex(accountId) {
    let h = 0;
    const s = String(accountId);
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % this.shardCount;
  }

  subscribe({
    connectionId,
    accountId,
    sessionId = null,
    channels = [],
    blockedIds = [],
    mutedIds = [],
    mutedThreads = [],
    customFilters = [],
    send,
    close = null,
  }) {
    if (!accountId || typeof send !== 'function') throw new Error('INVALID_SUBSCRIBER');
    const shard = this.shards[this.#shardIndex(accountId)];
    this.inactiveConns.delete(connectionId);
    const sub = {
      connectionId,
      accountId,
      sessionId,
      channels: new Set(channels),
      blockedIds: new Set(blockedIds),
      mutedIds: new Set(mutedIds),
      mutedThreads: new Set(mutedThreads),
      customFilters: Array.isArray(customFilters) ? [...customFilters] : [],
      send,
      close,
      active: true,
    };
    shard.set(connectionId, sub);

    return ({ purge = false } = {}) => {
      const existing = shard.get(connectionId);
      if (!existing) {
        if (purge) this.inactiveConns.delete(connectionId);
        return;
      }
      existing.active = false;
      shard.delete(connectionId);
      if (purge || this.draining) {
        this.inactiveConns.delete(connectionId);
        return;
      }
      if (this.deadQueueTtlMs > 0 && this.maxInactiveConns > 0) {
        const now = Date.now();
        this.#pruneExpiredInactive(now);
        while (this.inactiveConns.size >= this.maxInactiveConns) {
          const oldestKey = this.inactiveConns.keys().next().value;
          if (oldestKey === undefined) break;
          this.inactiveConns.delete(oldestKey);
          this.evictedInactiveConns += 1;
        }
        this.inactiveConns.set(connectionId, {
          connectionId,
          accountId: existing.accountId,
          sessionId: existing.sessionId,
          channels: new Set(existing.channels),
          blockedIds: new Set(existing.blockedIds),
          mutedIds: new Set(existing.mutedIds),
          mutedThreads: new Set(existing.mutedThreads),
          customFilters: [...existing.customFilters],
          queue: new CircularRingBuffer(this.deadQueueSize),
          evicted: false,
          evictedUpToSeq: 0,
          disconnectedAt: now,
          expiresAt: now + this.deadQueueTtlMs,
          disconnectedSeq: this.seq,
        });
      }
    };
  }

  setPresence(accountId, status, customText = '', { replicate = true } = {}) {
    if (!VALID_PRESENCE_STATUSES.has(status)) throw new Error('INVALID_PRESENCE');
    const entry = { status, customText: String(customText).slice(0, 100), updatedAt: new Date().toISOString() };
    this.presence.set(accountId, entry);
    return this.publish(
      {
        event: 'presence.updated',
        channelId: null,
        authorId: accountId,
        recipientIds: null,
        payload: { accountId, ...entry },
      },
      { replicate },
    );
  }

  publishTyping(
    { connectionId, accountId, channelId, rootPostId = null, isTyping = true } = {},
    { replicate = true } = {},
  ) {
    if (!connectionId || !accountId || !channelId) {
      return { ok: false, reason: 'INVALID_TYPING_ARGS', seq: this.seq, delivered: 0 };
    }
    const shard = this.shards[this.#shardIndex(accountId)];
    const sub = shard.get(connectionId);
    if (!sub || sub.accountId !== accountId || !sub.channels.has(channelId)) {
      return { ok: false, reason: 'NOT_CHANNEL_MEMBER', seq: this.seq, delivered: 0 };
    }
    const expiresAt = new Date(Date.now() + 4000).toISOString();
    const res = this.publish(
      {
        event: 'typing.updated',
        channelId,
        authorId: accountId,
        rootPostId: rootPostId ?? null,
        connectionId,
        payload: {
          channelId,
          accountId,
          rootPostId: rootPostId ?? null,
          isTyping: Boolean(isTyping),
          expiresAt,
        },
      },
      { replicate },
    );
    return { ok: true, ...res };
  }

  #canDeliver(sub, env) {
    return this.#evaluateDelivery(sub, env).deliver;
  }

  #evaluateDelivery(sub, env) {
    if (Array.isArray(env.recipientIds) && !env.recipientIds.includes(sub.accountId)) {
      return { deliver: false };
    }
    const skipChannelCheck = env.event === 'channel.created' && Array.isArray(env.recipientIds);
    if (env.channelId && !skipChannelCheck && !sub.channels.has(env.channelId)) {
      return { deliver: false };
    }
    if (env.event === 'filters_changed') {
      return { deliver: true };
    }
    if (env.authorId && (sub.blockedIds.has(env.authorId) || sub.mutedIds.has(env.authorId))) {
      return { deliver: false };
    }
    if (env.rootPostId && sub.mutedThreads?.has(env.rootPostId)) {
      return { deliver: false };
    }
    if (env.mandatory !== true && Array.isArray(sub.customFilters) && sub.customFilters.length > 0) {
      const text = extractFilterText(env);
      const statusId = env.payload?.id ?? env.id ?? null;
      const quotedPostId = env.payload?.quotedPostId ?? null;
      if (text || statusId || quotedPostId) {
        const res = evaluateCustomFilters(
          text,
          sub.customFilters,
          env.filterContext || 'feed',
          Date.now(),
          { statusId, quotedPostId },
        );
        if (res.action === 'hide') {
          return { deliver: false };
        }
        if (res.action === 'warn' || res.action === 'blur') {
          return { deliver: true, filterMatch: { action: res.action, matched: res.matched } };
        }
      }
    }
    return { deliver: true };
  }

  #formatDeliveredFrame(envelope, filterMatch) {
    const frame = {
      seq: envelope.seq,
      event: envelope.event,
      channelId: envelope.channelId,
      payload: envelope.payload,
      emittedAt: envelope.emittedAt,
    };
    if (envelope.connectionId) frame.connectionId = envelope.connectionId;
    if (filterMatch) frame.filterMatch = filterMatch;
    return frame;
  }

  #pruneExpiredInactive(now = Date.now()) {
    for (const [connId, entry] of this.inactiveConns) {
      if (now > entry.expiresAt) {
        this.inactiveConns.delete(connId);
      } else {
        break;
      }
    }
  }

  publish(
    {
      event,
      channelId = null,
      authorId = null,
      recipientIds = null,
      rootPostId = null,
      connectionId = null,
      filterContext = 'feed',
      mandatory = false,
      payload = {},
      emittedAt = null,
    },
    { replicate = true } = {},
  ) {
    const seq = ++this.seq;
    const envelope = {
      seq,
      event: String(event),
      channelId,
      authorId,
      recipientIds,
      rootPostId,
      connectionId: connectionId ?? null,
      filterContext,
      mandatory: Boolean(mandatory),
      payload,
      emittedAt: emittedAt || new Date().toISOString(),
    };

    // Global O(1) circular deadQueue resume buffer (for resumeSince compatibility)
    this.deadQueue.push(envelope);

    let delivered = 0;
    for (const shard of this.shards) {
      for (const sub of shard.values()) {
        const decision = this.#evaluateDelivery(sub, envelope);
        if (!decision.deliver) continue;
        try {
          sub.send(this.#formatDeliveredFrame(envelope, decision.filterMatch));
          delivered += 1;
        } catch {
          // Broken sockets are dropped without halting sibling deliveries
          sub.active = false;
          shard.delete(sub.connectionId);
        }
      }
    }

    const now = Date.now();
    this.#pruneExpiredInactive(now);
    for (const entry of this.inactiveConns.values()) {
      const decision = this.#evaluateDelivery(entry, envelope);
      if (!decision.deliver) continue;
      const dropped = entry.queue.push(envelope);
      if (dropped !== undefined) {
        entry.evicted = true;
        entry.evictedUpToSeq = dropped.seq;
      }
    }

    if (replicate && this.pubsub && typeof this.pubsub.publish === 'function') {
      const outbound = {
        originNodeId: this.nodeId,
        envelope: {
          event: envelope.event,
          channelId: envelope.channelId,
          authorId: envelope.authorId,
          recipientIds: envelope.recipientIds,
          rootPostId: envelope.rootPostId,
          connectionId: envelope.connectionId,
          filterContext: envelope.filterContext,
          mandatory: envelope.mandatory,
          payload: envelope.payload,
          emittedAt: envelope.emittedAt,
        },
      };
      try {
        Promise.resolve(this.pubsub.publish(this.pubsubChannel, JSON.stringify(outbound))).catch((err) => {
          this.#onPubSubError?.(err);
        });
      } catch (err) {
        this.#onPubSubError?.(err);
      }
    }

    return { seq, delivered };
  }

  /**
   * Replays missed events since `lastSeq` respecting current membership, blocks, mutes,
   * muted threads, and CustomFilters. Signals `truncated: true` if older events rolled out.
   */
  resumeSince({
    accountId,
    channels = [],
    blockedIds = [],
    mutedIds = [],
    mutedThreads = [],
    customFilters = [],
    lastSeq = 0,
  }) {
    const first = this.deadQueue.peekFirst();
    const oldest = first ? first.seq : this.seq + 1;
    const truncated = lastSeq > 0 && lastSeq < oldest - 1;
    const sub = {
      accountId,
      channels: new Set(channels),
      blockedIds: new Set(blockedIds),
      mutedIds: new Set(mutedIds),
      mutedThreads: new Set(mutedThreads),
      customFilters: Array.isArray(customFilters) ? customFilters : [],
    };
    const events = [];
    for (const env of this.deadQueue) {
      if (env.seq <= lastSeq) continue;
      const decision = this.#evaluateDelivery(sub, env);
      if (decision.deliver) {
        events.push(this.#formatDeliveredFrame(env, decision.filterMatch));
      }
    }
    return { truncated, latestSeq: this.seq, events };
  }

  /**
   * Per-connection deadQueue resume with diagnostics:
   * - conn_not_found
   * - old_conn_still_open
   * - missed_events_evicted
   * - success (lossless replay, re-filtered against current state)
   */
  resumeConnection({ connectionId, accountId, lastSeq = 0 }) {
    if (!connectionId || !accountId) {
      return { ok: false, reason: 'conn_not_found', latestSeq: this.seq };
    }

    for (const shard of this.shards) {
      const existing = shard.get(connectionId);
      if (existing) {
        if (existing.accountId !== accountId) {
          return { ok: false, reason: 'conn_not_found', latestSeq: this.seq };
        }
        if (existing.active) {
          return { ok: false, reason: 'old_conn_still_open', latestSeq: this.seq };
        }
      }
    }

    const entry = this.inactiveConns.get(connectionId);
    if (!entry || entry.accountId !== accountId) {
      return { ok: false, reason: 'conn_not_found', latestSeq: this.seq };
    }
    if (Date.now() > entry.expiresAt) {
      this.inactiveConns.delete(connectionId);
      return { ok: false, reason: 'conn_not_found', latestSeq: this.seq };
    }

    const seqNum = Number.isFinite(Number(lastSeq)) ? Number(lastSeq) : 0;
    if (entry.evicted && seqNum < entry.evictedUpToSeq) {
      this.inactiveConns.delete(connectionId);
      return { ok: false, reason: 'missed_events_evicted', latestSeq: this.seq };
    }

    const candidates = [];
    if (seqNum < entry.disconnectedSeq) {
      const firstGlobal = this.deadQueue.peekFirst();
      const oldestGlobal = firstGlobal ? firstGlobal.seq : this.seq + 1;
      if (seqNum < oldestGlobal - 1) {
        this.inactiveConns.delete(connectionId);
        return { ok: false, reason: 'missed_events_evicted', latestSeq: this.seq };
      }
      for (const env of this.deadQueue) {
        if (env.seq > seqNum && env.seq <= entry.disconnectedSeq) {
          candidates.push(env);
        }
      }
    }

    for (const env of entry.queue) {
      if (env.seq > Math.max(seqNum, entry.disconnectedSeq)) {
        candidates.push(env);
      }
    }

    const events = [];
    for (const env of candidates) {
      const decision = this.#evaluateDelivery(entry, env);
      if (decision.deliver) {
        events.push(this.#formatDeliveredFrame(env, decision.filterMatch));
      }
    }

    this.inactiveConns.delete(connectionId);
    return { ok: true, reason: 'success', connectionId, events, latestSeq: this.seq };
  }

  refreshSubscriber(accountId, nextState = {}) {
    let updated = 0;
    const shard = this.shards[this.#shardIndex(accountId)];
    for (const sub of shard.values()) {
      if (sub.accountId === accountId) {
        applySubscriberState(sub, nextState);
        updated += 1;
      }
    }
    for (const entry of this.inactiveConns.values()) {
      if (entry.accountId === accountId) {
        applySubscriberState(entry, nextState);
        updated += 1;
      }
    }
    return updated;
  }

  getSessionIdsForAccount(accountId) {
    const ids = new Set();
    const shard = this.shards[this.#shardIndex(accountId)];
    for (const sub of shard.values()) {
      if (sub.accountId === accountId && sub.sessionId) ids.add(sub.sessionId);
    }
    for (const entry of this.inactiveConns.values()) {
      if (entry.accountId === accountId && entry.sessionId) ids.add(entry.sessionId);
    }
    return [...ids];
  }

  getConnectedAccountIds() {
    const ids = new Set();
    for (const shard of this.shards) {
      for (const sub of shard.values()) ids.add(sub.accountId);
    }
    for (const entry of this.inactiveConns.values()) ids.add(entry.accountId);
    return [...ids];
  }

  /**
   * Batched graceful connection drain (HubDrain) to avoid thundering-herd disconnects.
   */
  async drain({
    batchSize = 100,
    batchDelayMs = 25,
    code = 1001,
    reason = 'SERVER_DRAINING',
  } = {}) {
    if (this.#drainPromise) {
      return await this.#drainPromise;
    }
    this.draining = true;
    this.stopAuthReaper();

    const safeBatchSize = Number.isFinite(batchSize) ? Math.max(1, Math.trunc(batchSize)) : 100;
    const safeDelayMs = Number.isFinite(batchDelayMs) ? Math.max(0, Number(batchDelayMs)) : 25;

    this.#drainPromise = (async () => {
      const activeSubs = [];
      for (const shard of this.shards) {
        for (const sub of shard.values()) {
          activeSubs.push({ shard, sub });
        }
      }

      let drained = 0;
      let batches = 0;
      for (let i = 0; i < activeSubs.length; i += safeBatchSize) {
        const batch = activeSubs.slice(i, i + safeBatchSize);
        batches += 1;
        for (const { shard, sub } of batch) {
          if (!sub.active) continue;
          sub.active = false;
          shard.delete(sub.connectionId);
          drained += 1;
          try {
            sub.close?.({ code, reason });
          } catch {
            // Ignore errors closing already-broken sockets
          }
        }
        if (i + safeBatchSize < activeSubs.length && safeDelayMs > 0) {
          await new Promise(resolve => setTimeout(resolve, safeDelayMs));
        }
      }

      this.inactiveConns.clear();
      return { drained, batches, code, reason };
    })();

    return await this.#drainPromise;
  }

  startAuthReaper({ checkActiveSessions, intervalMs = 5000, onError = null } = {}) {
    this.stopAuthReaper();
    if (typeof checkActiveSessions !== 'function') {
      throw new Error('INVALID_SESSION_CHECKER');
    }
    this.#checkActiveSessions = checkActiveSessions;
    this.#reaperOnError = onError;
    this.#reaperTimer = setInterval(() => {
      void this.runAuthCheck();
    }, intervalMs);
    this.#reaperTimer.unref?.();
  }

  stopAuthReaper() {
    if (this.#reaperTimer) {
      clearInterval(this.#reaperTimer);
      this.#reaperTimer = null;
    }
    this.#checkActiveSessions = null;
    this.#reaperOnError = null;
  }

  async runAuthCheck() {
    if (this.#reaping || !this.#checkActiveSessions) return { checked: 0, revoked: 0 };
    this.#reaping = true;
    try {
      this.#pruneExpiredInactive();
      const sessionIds = new Set();
      for (const shard of this.shards) {
        for (const sub of shard.values()) {
          if (sub.sessionId) sessionIds.add(sub.sessionId);
        }
      }
      for (const entry of this.inactiveConns.values()) {
        if (entry.sessionId) sessionIds.add(entry.sessionId);
      }

      const distinct = [...sessionIds];
      if (distinct.length === 0) return { checked: 0, revoked: 0 };

      const activeList = await this.#checkActiveSessions(distinct);
      const activeSet = new Set(Array.isArray(activeList) ? activeList : []);

      let revoked = 0;
      for (const shard of this.shards) {
        for (const sub of [...shard.values()]) {
          if (!sub.sessionId || activeSet.has(sub.sessionId)) continue;
          sub.active = false;
          shard.delete(sub.connectionId);
          revoked += 1;
          try {
            sub.close?.({ code: 4001, reason: 'SESSION_REVOKED' });
          } catch {
            // Ignore errors closing already-broken sockets
          }
        }
      }

      for (const [connId, entry] of [...this.inactiveConns.entries()]) {
        if (entry.sessionId && !activeSet.has(entry.sessionId)) {
          this.inactiveConns.delete(connId);
          revoked += 1;
        }
      }

      return { checked: distinct.length, revoked };
    } catch (err) {
      this.#reaperOnError?.(err);
      return { checked: 0, revoked: 0, error: err };
    } finally {
      this.#reaping = false;
    }
  }
}

/** Format an SSE event frame. */
export function formatSseEvent({ seq, event, data }) {
  return `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
