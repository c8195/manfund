import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresProdops } from './postgres-prodops.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/prodops.json', import.meta.url), 'utf8');

export function createProdopsHttpHandler({ authPool } = {}) {
  return async function handleProdopsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (method === 'GET' && path === '/api/v1/prodops/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw); return;
      }
      const route = path.slice('/api/v1/prodops/'.length);
      const maxBytes = route === 'expenses/receipt' ? 6 * 1024 * 1024 : (route === 'attendance' ? 4 * 1024 * 1024 : 64 * 1024);
      const body = method === 'POST' ? await readJsonBody(req, maxBytes) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresProdops(authPool, { route, method, body, token, params: url.searchParams });
      return sendApiResponse(res, status, data, { traceId, extraHeaders: { 'cache-control': 'no-store' } });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
