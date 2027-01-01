import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresCommunity } from './postgres-community.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/community.json', import.meta.url), 'utf8');

export function createCommunityHttpHandler({ authPool } = {}) {
  return async function handleCommunityRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (method === 'GET' && path === '/api/v1/community/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw); return;
      }
      const route = path.slice('/api/v1/community/'.length);
      const body = method === 'POST' ? await readJsonBody(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresCommunity(authPool, { route, method, body, token, params: url.searchParams });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
