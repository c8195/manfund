import { readFileSync } from 'node:fs';
import { resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { M7_MEDIA_ROUTES, postgresMedia } from './postgres-media.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/media.json', import.meta.url), 'utf8');

export { M7_MEDIA_ROUTES };

const MAX_SMALL_JSON_BYTES = 64 * 1024;
const MAX_CHUNK_JSON_BYTES = 6 * 1024 * 1024;
const MAX_CHUNK_BINARY_BYTES = Math.floor(4.5 * 1024 * 1024);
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

function readBoundedBuffer(req, maxBytes) {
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
      resolve(Buffer.concat(chunks));
    };

    const onError = (err) => fail(err);

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

const GET_ONLY_ROUTES = new Set([
  'openapi.json',
  'list',
  'detail',
  'preview',
  'uploads/status',
]);

const POST_ONLY_ROUTES = new Set([
  'uploads/init',
  'uploads/chunk',
  'uploads/assemble',
  'uploads/abort',
  'metadata/update',
  'delete',
]);

export function readMediaBinaryBody(req, maxBytes = MAX_CHUNK_BINARY_BYTES) {
  return readBoundedBuffer(req, maxBytes);
}

export async function readMediaJsonBody(req, maxBytes = MAX_SMALL_JSON_BYTES) {
  const buf = await readBoundedBuffer(req, maxBytes);
  try {
    const raw = buf.toString('utf8');
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error('INVALID_JSON');
  }
}

export function createMediaHttpHandler({ authPool, objectStorage = null } = {}) {
  return async function handleMediaRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (!path.startsWith('/api/v1/media/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      const route = path.slice('/api/v1/media/'.length);
      if (!M7_MEDIA_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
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
        if (route === 'uploads/chunk' && mediaType === 'application/octet-stream') {
          const chunkBytes = await readMediaBinaryBody(req, MAX_CHUNK_BINARY_BYTES);
          body = {
            sessionId: url.searchParams.get('sessionId'),
            chunkIndex: url.searchParams.get('chunkIndex'),
            chunkSha256: url.searchParams.get('chunkSha256'),
            chunkBytes,
          };
        } else {
          const limit = route === 'uploads/chunk' ? MAX_CHUNK_JSON_BYTES : MAX_SMALL_JSON_BYTES;
          const parsed = await readMediaJsonBody(req, limit);
          if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
            throw new Error('INVALID_JSON');
          }
          body = parsed;
        }
      }

      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data, extraHeaders] = await postgresMedia(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        headers: req.headers,
        objectStorage,
      });

      if (Buffer.isBuffer(data)) {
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
