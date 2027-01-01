import { readFileSync } from 'node:fs';
import {
  authorizeMetricsRequest,
  isNonLocalRuntimeMode,
  resolveTraceId,
  sendApiResponse,
  sendProblem,
} from '../platform/http-middleware.mjs';
import { M8_MODERATION_ROUTES, postgresModeration } from './postgres-moderation.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/moderation.json', import.meta.url), 'utf8');

export { M8_MODERATION_ROUTES };

const MAX_RFC8058_FORM_BYTES = 4 * 1024;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_CSV_IMPORT_BYTES = 1024 * 1024;
const DRAIN_EXTRA_BYTES = 8 * 1024 * 1024;
const DRAIN_TIMEOUT_MS = 500;

class PayloadTooLargeError extends Error {
  constructor(destroySocket = false) {
    super('PAYLOAD_TOO_LARGE');
    this.name = 'PayloadTooLargeError';
    this.destroySocket = destroySocket;
  }
}

function detachListeners(req, listeners) {
  for (const [event, fn] of listeners) {
    if (typeof req.off === 'function') {
      req.off(event, fn);
    } else if (typeof req.removeListener === 'function') {
      req.removeListener(event, fn);
    }
  }
}

function drainOversizedBody(req, maxBytes, alreadyDrained = 0) {
  const maxDrainTotal = maxBytes + DRAIN_EXTRA_BYTES;
  const rawLength = req?.headers?.['content-length'];
  const contentLength = rawLength !== undefined && rawLength !== '' ? Number(rawLength) : NaN;
  if (Number.isFinite(contentLength) && contentLength > maxDrainTotal) {
    return Promise.resolve(true);
  }
  if (!req || req.readableEnded || req.destroyed || typeof req.on !== 'function') {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let drained = alreadyDrained;
    let done = false;
    let timer = null;

    const settle = (shouldDestroy) => {
      if (done) return;
      done = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      detachListeners(req, [
        ['data', onDrainData],
        ['end', onDrainEnd],
        ['close', onDrainEnd],
        ['aborted', onDrainAbort],
        ['error', onDrainAbort],
      ]);
      resolve(shouldDestroy);
    };

    const onDrainData = (chunk) => {
      drained += chunk?.length || 0;
      if (drained > maxDrainTotal) {
        settle(true);
      }
    };
    const onDrainEnd = () => settle(false);
    const onDrainAbort = () => settle(true);

    timer = setTimeout(() => settle(true), DRAIN_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();

    req.on('data', onDrainData);
    req.on('end', onDrainEnd);
    req.on('close', onDrainEnd);
    req.on('aborted', onDrainAbort);
    req.on('error', onDrainAbort);
    if (typeof req.resume === 'function') req.resume();
  });
}

const GET_ONLY_ROUTES = new Set([
  'openapi.json',
  'metrics',
  'filters',
  'labelers',
  'mod-lists',
  'thread-mutes',
  'notifications/requests',
  'notifications/inbox',
  'push/subscriptions',
  'flags',
  'warnings',
  'domain-blocks',
  'domain-blocks/export.csv',
  'retention',
  'compliance/jobs',
  'compliance/jobs/download',
  'webhooks',
  'worker/health',
  'worker/dlq',
]);

const POST_ONLY_ROUTES = new Set([
  'filters/upsert',
  'filters/delete',
  'labelers/subscribe',
  'labelers/unsubscribe',
  'mod-lists/upsert',
  'mod-lists/delete',
  'thread-mutes/toggle',
  'notifications/requests/accept',
  'notifications/requests/dismiss',
  'notifications/deliver',
  'notifications/read',
  'push/subscribe',
  'push/unsubscribe',
  'push/test',
  'email/unsubscribe',
  'classify',
  'flags/create',
  'flags/decide',
  'warnings/issue',
  'warnings/appeal',
  'warnings/appeal/decide',
  'domain-blocks/upsert',
  'domain-blocks/delete',
  'domain-blocks/import.csv',
  'retention/upsert',
  'compliance/jobs/create',
  'webhooks/upsert',
  'webhooks/delete',
  'webhooks/test',
  'worker/dlq/replay',
  'worker/dlq/discard',
]);

function readRawTextBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const rawLength = req?.headers?.['content-length'];
    const contentLength = rawLength !== undefined && rawLength !== '' ? Number(rawLength) : NaN;
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      drainOversizedBody(req, maxBytes, 0).then((destroySocket) => {
        reject(new PayloadTooLargeError(destroySocket));
      });
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      detachListeners(req, [
        ['data', onData],
        ['end', onEnd],
        ['error', onError],
      ]);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      chunks.length = 0;
      reject(err);
    };

    const onData = (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        cleanup();
        chunks.length = 0;
        drainOversizedBody(req, maxBytes, total).then((destroySocket) => {
          reject(new PayloadTooLargeError(destroySocket));
        });
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };

    const onError = (err) => fail(err);

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function parseRfc8058Body(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('INVALID_RFC8058_BODY');
  }
  const params = new URLSearchParams(trimmed);
  const directive = params.get('List-Unsubscribe');
  if (directive !== 'One-Click') {
    throw new Error('INVALID_RFC8058_BODY');
  }
  const token = params.get('token');
  return token ? { listUnsubscribe: directive, token } : { listUnsubscribe: directive };
}

export function createModerationHttpHandler({ authPool } = {}) {
  return async function handleModerationRequest(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      let url;
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        return sendProblem(res, { status: 400, code: 'INVALID_URL', title: 'Malformed request URL', traceId });
      }
      const path = url.pathname;

      let route = null;
      if (path === '/metrics') {
        route = 'metrics';
      } else if (path.startsWith('/api/v1/moderation/')) {
        route = path.slice('/api/v1/moderation/'.length);
      } else {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }

      if (!M8_MODERATION_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (
        route === 'metrics' &&
        (path === '/metrics' || process.env.METRICS_BEARER_TOKEN?.trim() || isNonLocalRuntimeMode(process.env))
      ) {
        const metricsAuth = authorizeMetricsRequest(req, process.env);
        if (!metricsAuth.allowed) {
          return sendProblem(res, {
            status: metricsAuth.status,
            code: metricsAuth.code,
            title: metricsAuth.status === 401 ? 'Metrics authentication required' : 'Forbidden',
            traceId,
          });
        }
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      if (GET_ONLY_ROUTES.has(route) && method !== 'GET') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      if (POST_ONLY_ROUTES.has(route) && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }

      if (route === 'openapi.json') {
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        });
        res.end(openApiRaw);
        return;
      }

      let body = {};
      if (method === 'POST') {
        const rawCt = String(req.headers['content-type'] || '');
        const mediaType = rawCt.split(';')[0].trim().toLowerCase();

        if ((route === 'email/unsubscribe' || route === 'push/unsubscribe') && mediaType === 'application/x-www-form-urlencoded') {
          const rawForm = await readRawTextBody(req, MAX_RFC8058_FORM_BYTES);
          body = parseRfc8058Body(rawForm);
        } else if (route === 'domain-blocks/import.csv' && (mediaType === 'text/csv' || mediaType === 'text/plain')) {
          const rawCsv = await readRawTextBody(req, MAX_CSV_IMPORT_BYTES);
          body = { csv: rawCsv };
        } else {
          const limit = route === 'domain-blocks/import.csv' ? MAX_CSV_IMPORT_BYTES : MAX_JSON_BYTES;
          const rawJson = await readRawTextBody(req, limit);
          let parsed;
          try {
            parsed = rawJson ? JSON.parse(rawJson) : {};
          } catch {
            throw new Error('INVALID_JSON');
          }
          if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
            throw new Error('INVALID_JSON');
          }
          body = parsed;
        }
      }

      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data, extraHeaders] = await postgresModeration(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
      });

      if (
        typeof data === 'string' &&
        (extraHeaders?.['content-type']?.startsWith('text/plain') ||
          extraHeaders?.['content-type']?.startsWith('text/csv') ||
          extraHeaders?.['content-disposition'])
      ) {
        res.writeHead(status, {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
          ...extraHeaders,
        });
        res.end(data);
        return;
      }

      return sendApiResponse(res, status, data, { traceId, extraHeaders });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      if (code === 'PAYLOAD_TOO_LARGE') {
        if (err?.destroySocket && typeof res.once === 'function') {
          res.once('finish', () => {
            if (!req.destroyed && typeof req.destroy === 'function') {
              req.destroy();
            }
          });
        }
        return sendProblem(res, {
          status: 413,
          code,
          traceId,
          extraHeaders: { connection: 'close' },
        });
      }
      return sendProblem(res, { status: 400, code, traceId });
    }
  };
}
