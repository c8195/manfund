import { Client } from 'pg';
import { CircularRingBuffer } from './hub.mjs';

const DEFAULT_MAX_CONCURRENCY = 8;
const DEFAULT_MAX_QUEUE_DEPTH = 1024;

const HYDRATABLE_TABLES = new Set([
  'mf_community.channel_post',
  'mf_community.feed_post',
  'mf_community.post_comment',
  'mf_community.dm_message',
  'mf_hiring.inquiry_message',
  'mf_hiring.notification_inbox',
  'mf_hiring.notification_request',
  'mf_community.workspace_channel',
  'mf_community.account_presence',
  'mf_community.server_draft',
  'mf_community.channel_join_request',
  'mf_community.channel_bookmark',
  'mf_community.post_reaction',
  'mf_community.post_acknowledgement',
  'mf_community.quote_post',
  'mf_community.threadgate_policy',
  'mf_community.creative_poll',
  'mf_community.feed_like',
  'mf_community.feed_repost',
  'mf_community.article',
  'mf_community.article_coauthor',
  'mf_community.article_context_note',
  'mf_community.starter_pack',
  'mf_community.curated_collection',
  'mf_uploads.media_metadata',
  'mf_governance.account_warning',
  'mf_governance.content_flag',
  'mf_governance.compliance_export_job',
  'mf_community.subcommunity',
  'mf_community.slash_command_execution',
  'mf_events.podcast_show',
  'mf_events.event_session',
  'mf_orgs.org_lead_submission',
]);

function isControlPlaneBarrier(env) {
  if (!env || typeof env !== 'object') return false;
  const ev = String(env.event || '');
  const cat = String(env.category || '');
  if (ev === 'filters_changed' || cat === 'filters_changed') return true;
  if (ev.startsWith('channel.member_')) return true;
  return false;
}

function derivePgConfig(pgConfig, workerPool) {
  if (pgConfig) {
    return typeof pgConfig === 'string' ? { connectionString: pgConfig } : { ...pgConfig };
  }
  const opts = workerPool?.options;
  if (!opts) return null;
  const derived = {};
  if (opts.connectionString) derived.connectionString = opts.connectionString;
  if (opts.host) derived.host = opts.host;
  if (opts.port) derived.port = opts.port;
  if (opts.database) derived.database = opts.database;
  if (opts.user) derived.user = opts.user;
  if (opts.password !== undefined) derived.password = opts.password;
  if (opts.ssl !== undefined) derived.ssl = opts.ssl;
  return derived;
}

/**
 * Clean-room PostgreSQL LISTEN/NOTIFY bridge (`mf_realtime` channel).
 * Uses a bounded concurrent dispatcher with drop-newest backpressure,
 * strict control-plane ordering barriers (`filters_changed`, `channel.member_*`),
 * deduped bounded-batch account state refresh, and `{ replicate: false }`
 * publishing into `ShardedRealtimeHub`.
 */
export function createPgNotifyBridge({
  pgConfig = null,
  workerPool = null,
  hub,
  onError = () => {},
  ClientClass = Client,
  reconnectBaseMs = 250,
  reconnectMaxMs = 10_000,
  random = Math.random,
  maxConcurrency = DEFAULT_MAX_CONCURRENCY,
  maxQueueDepth = DEFAULT_MAX_QUEUE_DEPTH,
  refreshConcurrency = null,
} = {}) {
  if (!hub) throw new Error('HUB_REQUIRED');

  const effectiveMaxConcurrency = Number.isFinite(maxConcurrency)
    ? Math.max(1, Math.trunc(maxConcurrency))
    : DEFAULT_MAX_CONCURRENCY;
  const effectiveMaxQueueDepth = Number.isFinite(maxQueueDepth)
    ? Math.max(0, Math.trunc(maxQueueDepth))
    : DEFAULT_MAX_QUEUE_DEPTH;
  const effectiveRefreshConcurrency = Number.isFinite(refreshConcurrency) && refreshConcurrency !== null
    ? Math.max(1, Math.trunc(refreshConcurrency))
    : effectiveMaxConcurrency;

  const resolvedConfig = derivePgConfig(pgConfig, workerPool);
  let client = null;
  let stopping = false;
  let listening = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;

  const pendingQueue = new CircularRingBuffer(effectiveMaxQueueDepth);
  let inFlightCount = 0;
  let barrierActive = false;
  let processedCount = 0;
  let droppedCount = 0;
  const idleWaiters = [];

  function notifyIdleIfReady() {
    if (inFlightCount === 0 && pendingQueue.length === 0) {
      while (idleWaiters.length > 0) {
        const resolve = idleWaiters.shift();
        resolve();
      }
    }
  }

  function waitForIdle() {
    if (inFlightCount === 0 && pendingQueue.length === 0) {
      return Promise.resolve();
    }
    return new Promise(resolve => {
      idleWaiters.push(resolve);
    });
  }

  async function refreshAccount(accountId) {
    if (!workerPool || !accountId) return;
    const sessionIds = hub.getSessionIdsForAccount(accountId);
    if (sessionIds.length === 0) return;
    for (const sessionId of sessionIds) {
      try {
        const res = await workerPool.query('SELECT mf_identity.refresh_realtime_subscriber_state($1::uuid) AS state', [
          sessionId,
        ]);
        const state = res.rows[0]?.state;
        if (state?.ok) {
          hub.refreshSubscriber(accountId, state);
          return;
        }
      } catch (err) {
        onError(err);
      }
    }
  }

  async function refreshForEvent(env) {
    const targets = new Set();
    if (Array.isArray(env.recipientIds)) {
      for (const id of env.recipientIds) {
        if (id) targets.add(id);
      }
    }
    if (Array.isArray(env.silentRefreshIds) && env.silentRefreshIds.length > 0) {
      for (const id of env.silentRefreshIds) {
        if (id) targets.add(id);
      }
    } else if (env.table === 'mf_profile.safety_block') {
      const blockedId = env.payload?.blockedId ?? env.blockedId ?? null;
      if (blockedId) {
        targets.add(blockedId);
      } else {
        for (const id of hub.getConnectedAccountIds()) {
          if (id) targets.add(id);
        }
      }
    }

    const uniqueTargets = [...targets];
    if (uniqueTargets.length === 0) return;

    const workerCount = Math.min(effectiveRefreshConcurrency, uniqueTargets.length);
    let cursor = 0;
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < uniqueTargets.length) {
          const idx = cursor;
          cursor += 1;
          await refreshAccount(uniqueTargets[idx]);
        }
      }),
    );
  }

  async function processNotification(env) {
    if (!env || typeof env !== 'object' || !env.event) return;

    let payload = env.payload && typeof env.payload === 'object' ? { ...env.payload } : {};
    if (env.previewText !== undefined && payload.previewText === undefined) {
      payload.previewText = env.previewText;
    }
    if (env.id && !payload.id) payload.id = env.id;
    if (env.table && !payload.table) payload.table = env.table;
    if (env.op && !payload.op) payload.op = env.op;
    if (env.threadId && !payload.threadId) payload.threadId = env.threadId;
    if (env.rootPostId && !payload.rootPostId) payload.rootPostId = env.rootPostId;

    let recipientIds = env.recipientIds ?? null;
    const initialConnectionId = typeof env.connectionId === 'string' && env.connectionId
      ? env.connectionId
      : (typeof payload.connectionId === 'string' && payload.connectionId ? payload.connectionId : null);

    if (
      workerPool &&
      env.op !== 'DELETE' &&
      env.table &&
      env.id &&
      (env.needsHydration || HYDRATABLE_TABLES.has(env.table))
    ) {
      try {
        const res = await workerPool.query('SELECT mf_platform.hydrate_realtime_event($1::text, $2::uuid) AS data', [
          env.table,
          env.id,
        ]);
        const hydrated = res.rows[0]?.data;
        if (hydrated && typeof hydrated === 'object') {
          payload = { ...payload, ...hydrated };
          if (Array.isArray(hydrated.recipientIds)) {
            recipientIds = hydrated.recipientIds;
          }
        }
      } catch (err) {
        onError(err);
      }
    }

    const resolvedConnectionId = initialConnectionId ?? (
      typeof payload.connectionId === 'string' && payload.connectionId ? payload.connectionId : null
    );
    if (resolvedConnectionId && !payload.connectionId) {
      payload.connectionId = resolvedConnectionId;
    }

    if (env.table === 'mf_community.workspace_channel' && env.id && !payload.channelId) {
      payload.channelId = env.id;
    }

    const isMembershipRemoved = env.event === 'channel.member_removed';
    const shouldRefresh =
      env.event === 'filters_changed' ||
      env.event === 'channel.member_added' ||
      isMembershipRemoved;

    if (shouldRefresh && !isMembershipRemoved) {
      await refreshForEvent({ ...env, recipientIds });
    }

    // Never leak internal safety_block target metadata to blocker notifications
    if (env.table === 'mf_profile.safety_block') {
      delete payload.blockedId;
    }

    const isMediaEvent = env.category === 'media' || env.table === 'mf_uploads.media_metadata';
    if (isMediaEvent) {
      const ownerId = payload.ownerId ?? env.authorId ?? null;
      if (!Array.isArray(recipientIds) || recipientIds.length === 0) {
        recipientIds = ownerId ? [ownerId] : [];
      }
      if (recipientIds.length === 0) {
        return;
      }
    }

    hub.publish(
      {
        event: env.event,
        channelId: env.channelId ?? null,
        authorId: env.authorId ?? null,
        recipientIds,
        rootPostId: env.rootPostId ?? null,
        connectionId: resolvedConnectionId,
        filterContext: env.filterContext ?? (isMediaEvent ? 'media' : 'feed'),
        mandatory: Boolean(env.mandatory),
        payload,
      },
      { replicate: false },
    );

    if (isMembershipRemoved) {
      await refreshForEvent({ ...env, recipientIds });
    }
  }

  function startTask(task) {
    inFlightCount += 1;
    if (task.isBarrier) {
      barrierActive = true;
    }
    void (async () => {
      try {
        await processNotification(task.env);
        processedCount += 1;
      } catch (err) {
        onError(err);
      } finally {
        inFlightCount -= 1;
        if (task.isBarrier) {
          barrierActive = false;
        }
        task.resolve({ dropped: false });
        pump();
        notifyIdleIfReady();
      }
    })();
  }

  function pump() {
    if (barrierActive) return;
    while (pendingQueue.length > 0) {
      const head = pendingQueue.peekFirst();
      if (head.isBarrier) {
        if (inFlightCount > 0) {
          return;
        }
        pendingQueue.shift();
        startTask(head);
        return;
      }
      if (inFlightCount >= effectiveMaxConcurrency) {
        return;
      }
      pendingQueue.shift();
      startTask(head);
    }
  }

  function enqueueNotification(rawPayload) {
    let env;
    try {
      env = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
    } catch (err) {
      onError(err);
      return Promise.resolve({ dropped: false, invalid: true });
    }
    if (!env || typeof env !== 'object' || !env.event) {
      return Promise.resolve({ dropped: false, ignored: true });
    }

    const isBarrier = isControlPlaneBarrier(env);
    const canRunNow =
      pendingQueue.length === 0 &&
      !barrierActive &&
      (isBarrier ? inFlightCount === 0 : inFlightCount < effectiveMaxConcurrency);

    if (canRunNow) {
      return new Promise(resolve => {
        startTask({ env, isBarrier, resolve });
      });
    }

    if (pendingQueue.length >= effectiveMaxQueueDepth) {
      droppedCount += 1;
      onError(
        Object.assign(new Error('Realtime PG bridge queue full'), {
          code: 'REALTIME_BRIDGE_BACKPRESSURE',
        }),
      );
      return Promise.resolve({ dropped: true });
    }

    return new Promise(resolve => {
      pendingQueue.push({ env, isBarrier, resolve });
    });
  }

  function scheduleReconnect() {
    if (stopping || reconnectTimer || !resolvedConfig) return;
    const exp = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** Math.min(reconnectAttempt, 10));
    const delayMs = Math.round(exp * (0.75 + random() * 0.25));
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectAndListen().catch(err => {
        onError(err);
        scheduleReconnect();
      });
    }, delayMs);
    reconnectTimer.unref?.();
  }

  async function connectAndListen() {
    if (stopping) return;
    if (!resolvedConfig) throw new Error('PG_CONFIG_REQUIRED');

    const nextClient = new ClientClass(resolvedConfig);
    client = nextClient;

    nextClient.on('error', err => {
      listening = false;
      onError(err);
      if (client === nextClient) {
        client = null;
        try {
          void nextClient.end().catch(endErr => onError(endErr));
        } catch (syncErr) {
          onError(syncErr);
        }
        scheduleReconnect();
      }
    });

    nextClient.on('end', () => {
      if (client === nextClient) {
        listening = false;
        client = null;
        scheduleReconnect();
      }
    });

    nextClient.on('notification', msg => {
      if (msg?.channel === 'mf_realtime' && msg.payload) {
        void enqueueNotification(msg.payload);
      }
    });

    await nextClient.connect();
    if (stopping) {
      await nextClient.end().catch(endErr => onError(endErr));
      return;
    }
    await nextClient.query('LISTEN mf_realtime');
    listening = true;
    reconnectAttempt = 0;
  }

  return {
    async start() {
      stopping = false;
      await connectAndListen();
    },

    async stop() {
      stopping = true;
      listening = false;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const active = client;
      client = null;
      if (active) {
        try {
          await active.query('UNLISTEN mf_realtime');
        } catch {
          // Client may already be disconnected
        }
        try {
          await active.end();
        } catch {
          // Ignore close error
        }
      }
      await waitForIdle();
    },

    isListening() {
      return listening;
    },

    getStats() {
      return {
        listening,
        stopping,
        inFlightCount,
        queuedCount: pendingQueue.length,
        processedCount,
        droppedCount,
        maxConcurrency: effectiveMaxConcurrency,
        maxQueueDepth: effectiveMaxQueueDepth,
      };
    },

    handleNotification: enqueueNotification,
  };
}
