import { readFileSync } from 'node:fs';
import { extractClientIp, readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresSuperset } from './postgres-superset.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/superset.json', import.meta.url), 'utf8');

export function createSupersetHttpHandler({ authPool } = {}) {
  return async function handleSupersetRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (method === 'GET' && path === '/api/v1/superset/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/superset/'.length);
      const body = method === 'POST' ? await readJsonBody(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const remoteIp = extractClientIp(req);
      const rawDg = req.headers['x-mf-device-group'];
      const deviceGroupId = typeof rawDg === 'string' ? rawDg.trim() : undefined;
      const rawOrigin = req.headers['x-mf-realtime-origin'] ?? req.headers.origin;
      const origin = typeof rawOrigin === 'string' ? rawOrigin.trim() : undefined;
      const [status, data, extraHeaders] = await postgresSuperset(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        remoteIp,
        deviceGroupId,
        origin,
      });
      if (typeof data === 'string' && extraHeaders?.['content-type']?.startsWith('text/plain')) {
        res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-correlation-id': traceId, ...extraHeaders });
        res.end(data);
        return;
      }
      return sendApiResponse(res, status, data, { traceId, extraHeaders });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
