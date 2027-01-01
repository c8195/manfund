import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { isReleaseServiceMode } from '../../../packages/platform/service-discovery.mjs';
import { formatSseEvent, ShardedRealtimeHub } from './hub.mjs';
import {
  computeWebSocketAccept,
  encodeWsCloseFrame,
  encodeWsPingFrame,
  encodeWsPongFrame,
  encodeWsTextFrame,
  WsFrameParser,
} from './ws-protocol.mjs';

export { encodeWsTextFrame };

const DEFAULT_ALLOWED_ORIGINS = new Set(['http://127.0.0.1:3000', 'http://localhost:3000']);
const TICKET_RE = /^[A-Za-z0-9_-]{16,128}$/;
const BEARER_RE = /^Bearer ([A-Za-z0-9._-]{16,512})$/;
const COOKIE_RE = /(?:^|;\s*)(?:mf_session|mf_oidc_session)=([A-Za-z0-9._-]+)/;
const VALID_PRESENCE = new Set(['online', 'away', 'dnd', 'offline']);

function extractAuth(req, url, { allowTicket = true } = {}) {
  if (allowTicket) {
    const ticket = url.searchParams.get('ticket');
    if (ticket && TICKET_RE.test(ticket)) {
      return { kind: 'ticket', token: ticket };
    }
  }
  const bearer = BEARER_RE.exec(req.headers.authorization ?? '')?.[1];
  if (bearer) return { kind: 'bearer', token: bearer };
  const cookieHeader = String(req.headers.cookie || '');
  const cookieTok = COOKIE_RE.exec(cookieHeader)?.[1];
  if (cookieTok) return { kind: 'cookie', token: cookieTok };
  return null;
}

function writeJson(res, status, body, contentType = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function readOptionalJson(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function parseSeqParam(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number.parseInt(String(raw), 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Clean-room loopback SSE + WebSocket upgrade server (apps/realtime).
 * Supports short-lived single-use ?ticket=, Bearer header, and HttpOnly session cookie
 * with strict CSWSH Origin validation and RFC 6455 frame handling.
 */
export function createRealtimeServer({
  hub = new ShardedRealtimeHub(),
  allowedOrigins,
  authorize = async () => null,
  issueTicket = null,
  consumeTicket = null,
  resolveSession = null,
  pgBridge = null,
  pubsub = null,
  pingIntervalMs = 30_000,
} = {}) {
  const effectiveDefaultOrigins = isReleaseServiceMode() ? new Set() : DEFAULT_ALLOWED_ORIGINS;
  const sourceOrigins = allowedOrigins !== undefined ? allowedOrigins : effectiveDefaultOrigins;
  const origins = sourceOrigins instanceof Set ? sourceOrigins : new Set(sourceOrigins);

  const checkOrigin = (req, { requireOrigin = false } = {}) => {
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') return false;
    const origin = req.headers.origin;
    if (origin !== undefined) {
      return origins.has(String(origin));
    }
    return !requireOrigin;
  };

  async function resolvePrincipal(req, url) {
    const auth = extractAuth(req, url, { allowTicket: true });
    if (!auth) return null;
    let principal = null;
    if (auth.kind === 'ticket') {
      if (typeof consumeTicket === 'function') {
        principal = await consumeTicket(auth.token, req.headers.origin ? String(req.headers.origin) : null);
      } else {
        principal = await authorize(auth.token);
      }
    } else if (typeof resolveSession === 'function') {
      principal = await resolveSession(auth.token);
    } else {
      principal = await authorize(auth.token);
    }
    if (!principal || principal.ok === false || !principal.accountId) return null;
    return principal;
  }

  const server = createServer(async (req, res) => {
    const traceparentHeader = typeof req.headers?.traceparent === 'string' ? req.headers.traceparent : null;
    if (traceparentHeader && /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/i.test(traceparentHeader.trim())) {
      res.setHeader('traceparent', traceparentHeader.trim().toLowerCase());
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/api/v1/realtime/health') {
      const draining = Boolean(hub.draining);
      const bridgeStats = typeof pgBridge?.getStats === 'function' ? pgBridge.getStats() : null;
      const pubsubConnected = Boolean(
        pubsub && typeof pubsub.connected === 'boolean'
          ? pubsub.connected
          : hub.pubsubConnected,
      );
      writeJson(res, draining ? 503 : 200, {
        status: draining ? 'draining' : 'ok',
        nodeId: hub.nodeId ?? null,
        draining,
        seq: hub.seq,
        connections: hub.connectionCount,
        pgListening: pgBridge ? Boolean(pgBridge.isListening?.()) : false,
        bridgeStats,
        pubsubConnected,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/realtime/ticket') {
      const auth = extractAuth(req, url, { allowTicket: false });
      const requireOrigin = auth?.kind === 'cookie' || isReleaseServiceMode();
      if (!checkOrigin(req, { requireOrigin })) {
        writeJson(
          res,
          403,
          { status: 403, code: 'ORIGIN_NOT_ALLOWED', error: 'ORIGIN_NOT_ALLOWED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      if (!auth) {
        writeJson(
          res,
          401,
          { status: 401, code: 'AUTH_REQUIRED', error: 'AUTH_REQUIRED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      try {
        await readOptionalJson(req);
      } catch {
        writeJson(
          res,
          400,
          { status: 400, code: 'INVALID_JSON', error: 'INVALID_JSON' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      if (typeof issueTicket !== 'function') {
        writeJson(
          res,
          503,
          { status: 503, code: 'TICKET_UNAVAILABLE', error: 'TICKET_UNAVAILABLE' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      const origin = req.headers.origin ? String(req.headers.origin) : ([...origins][0] || '');
      if (!origin) {
        writeJson(
          res,
          403,
          { status: 403, code: 'ORIGIN_NOT_ALLOWED', error: 'ORIGIN_NOT_ALLOWED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      const issued = await issueTicket({ token: auth.token, origin, ttlSeconds: 30 });
      if (!issued || issued.ok === false || !issued.ticket) {
        writeJson(
          res,
          401,
          { status: 401, code: 'AUTH_REQUIRED', error: 'AUTH_REQUIRED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      writeJson(res, 201, {
        ticket: issued.ticket,
        expiresAt: issued.expiresAt,
        ttlSeconds: issued.ttlSeconds ?? 30,
        wsPath: '/api/v1/realtime/ws',
        ssePath: '/api/v1/realtime/stream',
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/realtime/stream') {
      if (hub.draining) {
        writeJson(
          res,
          503,
          { status: 503, code: 'SERVER_DRAINING', error: 'SERVER_DRAINING' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }
      if (!checkOrigin(req, { requireOrigin: isReleaseServiceMode() })) {
        writeJson(
          res,
          403,
          { status: 403, code: 'ORIGIN_NOT_ALLOWED', error: 'ORIGIN_NOT_ALLOWED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }

      const principal = await resolvePrincipal(req, url);
      if (!principal) {
        writeJson(
          res,
          401,
          { status: 401, code: 'AUTH_REQUIRED', error: 'AUTH_REQUIRED' },
          'application/problem+json; charset=utf-8',
        );
        return;
      }

      const requestedConnId = url.searchParams.get('connectionId');
      const parsedSeq = parseSeqParam(
        req.headers['last-event-id'] ?? url.searchParams.get('lastSeq') ?? url.searchParams.get('seq'),
      );
      const lastSeq = parsedSeq ?? 0;

      let activeConnectionId;
      let diagnostic = null;
      let truncated = false;
      let replayed = [];

      if (requestedConnId) {
        const resume = hub.resumeConnection({
          connectionId: requestedConnId,
          accountId: principal.accountId,
          lastSeq,
        });
        if (resume.ok) {
          activeConnectionId = requestedConnId;
          replayed = resume.events;
        } else {
          activeConnectionId = randomUUID();
          diagnostic = {
            reason: resume.reason,
            resyncRequired: true,
            latestSeq: resume.latestSeq ?? hub.seq,
          };
        }
      } else {
        activeConnectionId = randomUUID();
        if (parsedSeq !== null && parsedSeq > 0) {
          const missed = hub.resumeSince({ ...principal, lastSeq: parsedSeq });
          truncated = missed.truncated;
          replayed = missed.events;
        }
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-content-type-options': 'nosniff',
      });

      let closed = false;
      let keepaliveTimer = null;

      const unsub = hub.subscribe({
        connectionId: activeConnectionId,
        ...principal,
        send(ev) {
          if (closed) return;
          res.write(formatSseEvent({ seq: ev.seq, event: ev.event, data: ev }));
        },
        close({ code = 4001, reason = 'SESSION_REVOKED' } = {}) {
          if (closed) return;
          closed = true;
          if (keepaliveTimer) {
            clearInterval(keepaliveTimer);
            keepaliveTimer = null;
          }
          try {
            const sseEventName = code === 1001 || reason === 'SERVER_DRAINING'
              ? 'server.draining'
              : 'session.revoked';
            res.write(formatSseEvent({ seq: hub.seq, event: sseEventName, data: { code, reason } }));
          } catch {
            // Stream may already be closed
          }
          try {
            res.end();
          } catch {
            // Ignore end errors
          }
        },
      });

      res.write(formatSseEvent({ seq: hub.seq, event: 'connected', data: { connectionId: activeConnectionId } }));
      if (diagnostic) {
        res.write(formatSseEvent({ seq: hub.seq, event: 'reconnect_diagnostic', data: diagnostic }));
      }
      if (truncated) {
        res.write(formatSseEvent({ seq: hub.seq, event: 'stream.truncated', data: { resyncRequired: true } }));
      }
      for (const ev of replayed) {
        res.write(formatSseEvent({ seq: ev.seq, event: ev.event, data: ev }));
      }

      if (pingIntervalMs > 0) {
        keepaliveTimer = setInterval(() => {
          if (closed) return;
          try {
            res.write(': keepalive\n\n');
          } catch {
            // Ignore write error; close handler cleans up
          }
        }, pingIntervalMs);
        keepaliveTimer.unref?.();
      }

      req.on('close', () => {
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        if (!closed) {
          closed = true;
          unsub();
        }
      });
      return;
    }

    writeJson(
      res,
      404,
      { status: 404, code: 'NOT_FOUND', error: 'NOT_FOUND' },
      'application/problem+json; charset=utf-8',
    );
  });

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname !== '/api/v1/realtime/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (hub.draining) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!checkOrigin(req, { requireOrigin: isReleaseServiceMode() })) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (String(req.headers['sec-websocket-version'] || '') !== '13') {
      socket.write('HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key || typeof key !== 'string' || !key.trim()) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const principal = await resolvePrincipal(req, url);
    if (!principal) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const requestedConnId = url.searchParams.get('connectionId');
    const parsedSeq = parseSeqParam(url.searchParams.get('lastSeq') ?? url.searchParams.get('seq'));
    const lastSeq = parsedSeq ?? 0;

    let activeConnectionId;
    let diagnostic = null;
    let replayed = [];

    if (requestedConnId) {
      const resume = hub.resumeConnection({
        connectionId: requestedConnId,
        accountId: principal.accountId,
        lastSeq,
      });
      if (resume.ok) {
        activeConnectionId = requestedConnId;
        replayed = resume.events;
      } else {
        activeConnectionId = randomUUID();
        diagnostic = {
          reason: resume.reason,
          resyncRequired: true,
          latestSeq: resume.latestSeq ?? hub.seq,
        };
      }
    } else {
      activeConnectionId = randomUUID();
      if (parsedSeq !== null && parsedSeq > 0) {
        const missed = hub.resumeSince({ ...principal, lastSeq: parsedSeq });
        replayed = missed.events;
      }
    }

    const accept = computeWebSocketAccept(key.trim());
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    let closed = false;
    let pingTimer = null;

    const cleanup = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const unsub = hub.subscribe({
      connectionId: activeConnectionId,
      ...principal,
      send(ev) {
        if (closed || socket.destroyed) return;
        socket.write(encodeWsTextFrame(JSON.stringify(ev)));
      },
      close({ code = 4001, reason = 'SESSION_REVOKED' } = {}) {
        if (closed || socket.destroyed) return;
        closed = true;
        cleanup();
        try {
          socket.write(encodeWsCloseFrame(code, reason));
        } catch {
          // Ignore write errors on closing socket
        }
        try {
          socket.end();
        } catch {
          // Ignore end errors
        }
      },
    });

    const sendFrameObj = obj => {
      if (!closed && !socket.destroyed) {
        socket.write(encodeWsTextFrame(JSON.stringify(obj)));
      }
    };

    sendFrameObj({
      event: 'connected',
      seq: hub.seq,
      payload: { connectionId: activeConnectionId },
      emittedAt: new Date().toISOString(),
    });
    if (diagnostic) {
      sendFrameObj({
        event: 'reconnect_diagnostic',
        seq: hub.seq,
        payload: diagnostic,
        emittedAt: new Date().toISOString(),
      });
    }
    for (const ev of replayed) {
      sendFrameObj(ev);
    }

    const parser = new WsFrameParser({ maxPayloadBytes: 1048576, requireMasked: true });

    const closeWithError = (code, reason) => {
      if (closed) return;
      closed = true;
      cleanup();
      unsub();
      if (!socket.destroyed) {
        try {
          socket.write(encodeWsCloseFrame(code, reason));
        } catch {
          // Ignore write errors
        }
        socket.end();
      }
    };

    const handleChunk = chunk => {
      if (closed) return;
      const { frames, error } = parser.push(chunk);
      for (const frame of frames) {
        if (closed) break;
        if (frame.type === 'ping') {
          if (!socket.destroyed) socket.write(encodeWsPongFrame(frame.payload));
        } else if (frame.type === 'pong') {
          // Keepalive acknowledged
        } else if (frame.type === 'close') {
          closed = true;
          cleanup();
          unsub();
          if (!socket.destroyed) {
            try {
              socket.write(encodeWsCloseFrame(frame.code === 1005 ? 1000 : frame.code, ''));
            } catch {
              // Ignore write error
            }
            socket.end();
          }
          return;
        } else if (frame.type === 'text') {
          let msg = null;
          try {
            msg = JSON.parse(frame.text);
          } catch {
            continue;
          }
          if (!msg || typeof msg !== 'object') continue;
          if (msg.type === 'ping') {
            sendFrameObj({
              event: 'pong',
              seq: hub.seq,
              payload: { ts: msg.ts ?? Date.now() },
              emittedAt: new Date().toISOString(),
            });
          } else if (msg.type === 'presence' && VALID_PRESENCE.has(msg.status)) {
            hub.setPresence(principal.accountId, msg.status, typeof msg.customText === 'string' ? msg.customText : '');
          } else if (msg.type === 'typing' && typeof msg.channelId === 'string' && msg.channelId.trim()) {
            hub.publishTyping({
              connectionId: activeConnectionId,
              accountId: principal.accountId,
              channelId: msg.channelId.trim(),
              rootPostId: typeof msg.rootPostId === 'string' && msg.rootPostId.trim() ? msg.rootPostId.trim() : null,
              isTyping: msg.isTyping !== false,
            });
          } else if (msg.type === 'echo') {
            sendFrameObj({
              event: 'echo',
              seq: hub.seq,
              payload: msg.payload ?? null,
              emittedAt: new Date().toISOString(),
            });
          }
        }
      }
      if (error) {
        closeWithError(error.code, error.reason);
      }
    };

    socket.on('data', handleChunk);
    if (head && head.length > 0) {
      handleChunk(head);
    }

    if (pingIntervalMs > 0) {
      pingTimer = setInterval(() => {
        if (closed || socket.destroyed) return;
        try {
          socket.write(encodeWsPingFrame());
        } catch {
          // Ignore write errors
        }
      }, pingIntervalMs);
      pingTimer.unref?.();
    }

    const onDisconnect = () => {
      cleanup();
      if (!closed) {
        closed = true;
        unsub();
      }
    };

    socket.on('close', onDisconnect);
    socket.on('error', onDisconnect);
  });

  return { server, hub };
}
