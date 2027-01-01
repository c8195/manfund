import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresHiring } from './postgres-hiring.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/hiring.json', import.meta.url), 'utf8');

export function createHiringHttpHandler({ authPool, objectStorage } = {}) {
  return async function handleHiringRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (method === 'GET' && path === '/api/v1/hiring/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/hiring/'.length);
      const body = method === 'POST' ? await readJsonBody(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresHiring(authPool, {
        route, method, body, token, params: url.searchParams, objectStorage,
      });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
