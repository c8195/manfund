import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresGovernance } from './postgres-governance.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/governance.json', import.meta.url), 'utf8');

export function createGovernanceHttpHandler({ authPool } = {}) {
  return async function handleGovernanceRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (method === 'GET' && path === '/api/v1/governance/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/governance/'.length);
      const body = method === 'POST' ? await readJsonBody(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresGovernance(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        headers: req.headers,
        remoteIp: req.socket?.remoteAddress || '127.0.0.1',
      });
      const extraHeaders = status === 429 && data?.retryAfterSeconds ? { 'retry-after': String(data.retryAfterSeconds) } : {};
      return sendApiResponse(res, status, data, { traceId, extraHeaders });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
