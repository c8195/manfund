import http from 'node:http';

/**
 * Loopback HTTP health/readiness server for apps/worker (`GET /healthz`, `GET /readyz`).
 * Enabled when WORKER_HEALTH_PORT is set.
 */
export function createWorkerHealthServer({
  host = '127.0.0.1',
  port = 0,
  getStatus = () => ({ status: 'READY', draining: false, stopped: false }),
  isHealthy = null,
  isReady = null,
  logger = null,
} = {}) {
  const numPort = Number(port);
  if (!Number.isInteger(numPort) || numPort < 0 || numPort > 65535) {
    throw new Error(`INVALID_WORKER_HEALTH_PORT: ${String(port)}`);
  }

  let server = null;
  let listeningPort = numPort;
  const startedAt = Date.now();

  const handleRequest = (req, res) => {
    const method = String(req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
      if (method !== 'HEAD') {
        res.end(JSON.stringify({ ok: false, error: 'METHOD_NOT_ALLOWED' }));
      } else {
        res.end();
      }
      return;
    }

    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'INVALID_URL' }));
      return;
    }

    let statusSnapshot = {};
    try {
      statusSnapshot = getStatus() || {};
    } catch (err) {
      logger?.log?.('error', 'worker.health.status_error', { error: err });
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
      if (method !== 'HEAD') {
        res.end(JSON.stringify({ ok: false, status: 'ERROR' }));
      } else {
        res.end();
      }
      return;
    }

    const draining = Boolean(statusSnapshot.draining);
    const stopped = Boolean(statusSnapshot.stopped);
    const stopTimedOut = Boolean(statusSnapshot.stopTimedOut);
    const currentError = statusSnapshot.currentError !== undefined ? statusSnapshot.currentError : (statusSnapshot.lastError ?? null);
    const derivedStatus = statusSnapshot.status
      ? String(statusSnapshot.status)
      : (stopTimedOut ? 'STOPPED_TIMEOUT' : stopped ? 'STOPPED' : draining ? 'DRAINING' : (currentError ? 'DEGRADED' : 'READY'));
    const healthy = typeof isHealthy === 'function' ? Boolean(isHealthy(statusSnapshot)) : (!stopped && !stopTimedOut);
    const ready = typeof isReady === 'function' ? Boolean(isReady(statusSnapshot)) : (!draining && !stopped && !stopTimedOut);

    if (pathname === '/healthz') {
      const code = healthy ? 200 : 503;
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      if (method !== 'HEAD') {
        res.end(JSON.stringify({
          ok: healthy,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          ...statusSnapshot,
          status: derivedStatus,
        }));
      } else {
        res.end();
      }
      return;
    }

    if (pathname === '/readyz') {
      const code = ready && healthy ? 200 : 503;
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      if (method !== 'HEAD') {
        res.end(JSON.stringify({
          ok: ready && healthy,
          ready,
          status: derivedStatus,
          draining,
          stopped,
          stopTimedOut,
          timedOutWorkCount: Number(statusSnapshot.timedOutWorkCount ?? 0),
          timedOutWork: Array.isArray(statusSnapshot.timedOutWork) ? statusSnapshot.timedOutWork : [],
          inFlight: Number(statusSnapshot.inFlight ?? 0),
          currentError,
          lastError: statusSnapshot.lastError ?? null,
          lastErrorAt: statusSnapshot.lastErrorAt ?? null,
          queueDepth: statusSnapshot.queueDepth ?? null,
          queueDepthKnown: Boolean(statusSnapshot.queueDepthKnown),
          backlogAlerts: Array.isArray(statusSnapshot.backlogAlerts) ? statusSnapshot.backlogAlerts : [],
        }));
      } else {
        res.end();
      }
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    if (method !== 'HEAD') {
      res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
    } else {
      res.end();
    }
  };

  return {
    get port() {
      return listeningPort;
    },
    start() {
      if (server) {
        return Promise.resolve({
          host,
          port: listeningPort,
          url: `http://${host}:${listeningPort}`,
        });
      }
      server = http.createServer(handleRequest);
      return new Promise((resolve, reject) => {
        server.once('error', (err) => {
          logger?.log?.('error', 'worker.health.listen_error', { host, port: numPort, error: err });
          reject(err);
        });
        server.listen(numPort, host, () => {
          const addr = server.address();
          listeningPort = typeof addr === 'object' && addr ? addr.port : numPort;
          resolve({
            host,
            port: listeningPort,
            url: `http://${host}:${listeningPort}`,
          });
        });
      });
    },
    close() {
      if (!server) return Promise.resolve();
      const srv = server;
      server = null;
      return new Promise((resolve, reject) => {
        srv.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}
