import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresCredits } from './postgres-credits.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/credits.json', import.meta.url), 'utf8');

export function createCreditsHttpHandler({ authPool } = {}) {
  return async function handleCreditsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (!path.startsWith('/api/v1/credits/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      if (method === 'GET' && path === '/api/v1/credits/openapi.json') {
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/credits/'.length);
      const maxBodyBytes = route === 'orgs/showcases/upsert' ? 256 * 1024 : 64 * 1024;
      const body = method === 'POST' ? await readJsonBody(req, maxBodyBytes) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresCredits(authPool, { route, method, body, token, params: url.searchParams });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
//code rechecked for testing. 