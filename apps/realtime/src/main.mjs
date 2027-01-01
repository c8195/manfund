import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { Pool } from 'pg';
import { createValkeyCacheClient } from '../../../packages/platform/cache-valkey.mjs';
import { resolvePgConnectionConfig } from '../../../packages/platform/db-pools.mjs';
import {
  isReleaseServiceMode,
  resolveServiceHostPort,
  resolveTrustedPublicOrigin,
} from '../../../packages/platform/service-discovery.mjs';
import { ShardedRealtimeHub } from './hub.mjs';
import { createPgNotifyBridge } from './pg-bridge.mjs';
import { createRealtimeServer } from './server.mjs';

const DEFAULT_ORIGINS = ['http://127.0.0.1:3000', 'http://localhost:3000'];

function parseAllowedOrigins(raw, env = process.env) {
  const release = isReleaseServiceMode(env);
  const set = release ? new Set() : new Set(DEFAULT_ORIGINS);
  try {
    const trustedOrigin = resolveTrustedPublicOrigin({ env });
    if (trustedOrigin) {
      set.add(new URL(trustedOrigin).origin);
    }
  } catch {
    // Do not fall back to loopback origins in release mode when public origin is missing/invalid.
  }
  if (raw) {
    for (const part of String(raw).split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (release) {
        try {
          set.add(resolveTrustedPublicOrigin({ env: { ...env, MANFUND_PUBLIC_ORIGIN: trimmed } }));
        } catch {
          // Reject non-HTTPS, loopback, wildcard, and internal origins in release mode.
        }
      } else {
        set.add(trimmed.replace(/\/+$/, ''));
      }
    }
  }
  return set;
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest();
}

function resolveBindEndpoint(options) {
  const rawEnvPort = process.env.REALTIME_PORT;
  const rawHost = options.host ?? (process.env.REALTIME_HOST?.trim() || '127.0.0.1');
  if (options.port === 0 || (options.port === undefined && rawEnvPort === '0')) {
    return { host: rawHost, port: 0 };
  }
  const rawPort = options.port !== undefined ? String(options.port) : (rawEnvPort?.trim() || '3002');
  const serviceEndpoint = resolveServiceHostPort('realtime', {
    env: {
      MANFUND_MODE: process.env.MANFUND_MODE,
      MANFUND_ENV: process.env.MANFUND_ENV,
      REALTIME_HOST: rawHost,
      REALTIME_PORT: rawPort,
    },
    defaultHost: '127.0.0.1',
    defaultPort: 3002,
    allowLoopback: true,
    allowBindHost: true,
  });
  const host = options.host ?? serviceEndpoint.host;
  const port = options.port ?? serviceEndpoint.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('INVALID_REALTIME_PORT');
  }
  return { host, port };
}

/**
 * Starts the MAN-FUND Realtime Gateway (HTTP/SSE/WS + PG LISTEN/NOTIFY bridge
 * + optional Valkey Pub/Sub fan-out + batched HubDrain + session reaper).
 */
export async function startRealtimeGateway(options = {}) {
  const { host, port } = resolveBindEndpoint(options);

  const allowedOrigins = options.allowedOrigins
    ? new Set(options.allowedOrigins)
    : parseAllowedOrigins(process.env.REALTIME_ALLOWED_ORIGINS);

  const authCheckIntervalMs = options.authCheckIntervalMs ?? Number(process.env.REALTIME_AUTH_CHECK_MS ?? 5000);
  const onError = typeof options.onError === 'function' ? options.onError : () => {};

  let workerPool = options.workerPool ?? null;
  let ownsWorkerPool = false;
  if (!workerPool && options.pgConfig) {
    const overrides = typeof options.pgConfig === 'string'
      ? { connectionString: options.pgConfig, max: 4 }
      : { max: 4, ...options.pgConfig };
    const cfg = resolvePgConnectionConfig({ role: 'worker', env: process.env, overrides });
    workerPool = new Pool(cfg);
    workerPool.on('error', onError);
    ownsWorkerPool = true;
  } else if (
    !workerPool &&
    (process.env.WORKER_DATABASE_URL ||
      process.env.DATABASE_URL ||
      process.env.WORKER_PG_HOST ||
      process.env.PGHOST)
  ) {
    const cfg = resolvePgConnectionConfig({ role: 'worker', env: process.env, overrides: { max: 4 } });
    workerPool = new Pool(cfg);
    workerPool.on('error', onError);
    ownsWorkerPool = true;
  }

  const authPool = options.authPool ?? null;

  let valkeyClient = null;
  let ownsValkeyClient = false;
  let pubsub = options.pubsub ?? null;
  let ownsPubSub = false;

  if (!pubsub && options.enablePubSub !== false) {
    const valkeyUrl = typeof options.valkeyUrl === 'string'
      ? options.valkeyUrl.trim()
      : (typeof process.env.VALKEY_URL === 'string' ? process.env.VALKEY_URL.trim() : '');
    if (valkeyUrl) {
      valkeyClient = createValkeyCacheClient({
        url: valkeyUrl,
        env: process.env,
        logger: options.logger ?? null,
      });
      ownsValkeyClient = true;
      pubsub = valkeyClient.createPubSubAdapter();
      ownsPubSub = true;
    }
  }

  const hub =
    options.hub ??
    new ShardedRealtimeHub({
      shardCount: options.shardCount ?? 4,
      deadQueueSize: options.deadQueueSize ?? 128,
      deadQueueTtlMs: options.deadQueueTtlMs ?? 120_000,
      maxInactiveConns: options.maxInactiveConns ?? 10_000,
      nodeId: options.nodeId,
      pubsub,
      pubsubChannel: options.pubsubChannel,
      onPubSubError: onError,
    });

  if (pubsub && typeof hub.startPubSub === 'function') {
    await hub.startPubSub().catch(onError);
  }

  const consumeTicket =
    options.consumeTicket ??
    (workerPool
      ? async (ticket, origin) => {
          try {
            const res = await workerPool.query(
              'SELECT mf_identity.consume_realtime_ticket($1::bytea, $2::text) AS data',
              [sha256(ticket), origin ?? null],
            );
            const data = res.rows[0]?.data;
            return data?.ok ? data : null;
          } catch (err) {
            onError(err);
            return null;
          }
        }
      : null);

  const resolveSession =
    options.resolveSession ??
    (workerPool
      ? async token => {
          try {
            const res = await workerPool.query(
              'SELECT mf_identity.resolve_realtime_session($1::bytea) AS data',
              [sha256(token)],
            );
            const data = res.rows[0]?.data;
            return data?.ok ? data : null;
          } catch (err) {
            onError(err);
            return null;
          }
        }
      : null);

  const issueTicket =
    options.issueTicket ??
    (authPool
      ? async ({ token, origin, ttlSeconds = 30 }) => {
          try {
            const rawTicket = randomBytes(24).toString('base64url');
            const res = await authPool.query(
              'SELECT mf_identity.issue_realtime_ticket($1::bytea, $2::bytea, $3::text, $4::integer) AS data',
              [sha256(token), sha256(rawTicket), origin, ttlSeconds],
            );
            const row = res.rows[0]?.data;
            if (!row?.expiresAt) return null;
            return { ticket: rawTicket, expiresAt: row.expiresAt, ttlSeconds };
          } catch {
            return null;
          }
        }
      : null);

  const checkActiveSessions =
    options.checkActiveSessions ??
    (workerPool
      ? async sessionIds => {
          const res = await workerPool.query('SELECT mf_identity.check_active_sessions($1::uuid[]) AS ids', [
            sessionIds,
          ]);
          return res.rows[0]?.ids ?? [];
        }
      : null);

  const shouldEnablePgBridge =
    options.enablePgBridge !== false &&
    (options.pgBridge !== undefined || Boolean(options.pgConfig || workerPool));

  const pgBridge =
    options.pgBridge !== undefined
      ? options.pgBridge
      : shouldEnablePgBridge
        ? createPgNotifyBridge({
            pgConfig: options.pgConfig ?? null,
            workerPool,
            hub,
            onError,
            maxConcurrency: options.bridgeMaxConcurrency,
            maxQueueDepth: options.bridgeMaxQueueDepth,
          })
        : null;

  const { server } = createRealtimeServer({
    hub,
    allowedOrigins,
    authorize: options.authorize,
    issueTicket,
    consumeTicket,
    resolveSession,
    pgBridge,
    pubsub,
    pingIntervalMs: options.pingIntervalMs,
  });

  if (pgBridge) {
    await pgBridge.start();
  }

  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (err) {
    if (pgBridge) await pgBridge.stop().catch(onError);
    if (typeof hub.stopPubSub === 'function') await hub.stopPubSub().catch(onError);
    if (ownsPubSub && pubsub && typeof pubsub.close === 'function') await pubsub.close().catch(onError);
    if (ownsValkeyClient && valkeyClient && typeof valkeyClient.close === 'function') await valkeyClient.close().catch(onError);
    if (ownsWorkerPool && workerPool) await workerPool.end().catch(onError);
    throw err;
  }

  if (checkActiveSessions) {
    hub.startAuthReaper({
      checkActiveSessions,
      intervalMs: authCheckIntervalMs,
      onError,
    });
  }

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${host}:${boundPort}`;

  let closing = null;
  async function close() {
    if (closing) return closing;
    closing = (async () => {
      hub.stopAuthReaper();
      if (pgBridge) {
        await pgBridge.stop().catch(onError);
      }
      await hub
        .drain({
          batchSize: options.drainBatchSize ?? 100,
          batchDelayMs: options.drainBatchDelayMs ?? 25,
          code: 1001,
          reason: 'SERVER_DRAINING',
        })
        .catch(onError);
      if (typeof hub.stopPubSub === 'function') {
        await hub.stopPubSub().catch(onError);
      }
      if (ownsPubSub && pubsub && typeof pubsub.close === 'function') {
        await pubsub.close().catch(onError);
      }
      if (ownsValkeyClient && valkeyClient && typeof valkeyClient.close === 'function') {
        await valkeyClient.close().catch(onError);
      }
      await new Promise(resolve => {
        const forceTimer = setTimeout(() => {
          server.closeAllConnections?.();
          resolve();
        }, options.closeGraceTimeoutMs ?? 2000);
        forceTimer.unref?.();
        server.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
        server.closeIdleConnections?.();
      });
      if (ownsWorkerPool && workerPool) {
        await workerPool.end().catch(onError);
      }
    })();
    return closing;
  }

  return {
    server,
    hub,
    pgBridge,
    pubsub,
    nodeId: hub.nodeId,
    host,
    port: boundPort,
    url,
    close,
  };
}

if (import.meta.main) {
  let gateway = null;
  const shutdown = () => {
    if (!gateway) return;
    void gateway.close().catch(() => {
      process.exitCode = 1;
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, shutdown);
  }
  gateway = await startRealtimeGateway();
  console.log(`MAN-FUND realtime ${gateway.url}`);
}
