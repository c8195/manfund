import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresSandbox } from './postgres-sandbox.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/sandbox.json', import.meta.url), 'utf8');

export const SANDBOX_ROUTES = new Set([
  'overview',
  'adr012/escrow/hold',
  'adr012/escrow/transition',
  'adr012/tickets/purchase',
  'adr012/tickets/refund',
  'adr012/invoices/create',
  'adr012/invoices/pay',
  'adr012/sponsors/create',
  'adr012/investments/create',
  'adr019/attendance/issue',
  'adr019/attendance/checkin',
  'adr020/videos/create',
  'adr020/videos/transcode',
  'federation/activity/publish',
  'federation/activity/withdraw',
  'federation/fasp/register',
  'catalog/ingest',
  'catalog/takedown',
  'pilot/config',
  'pilot/requests/create',
  'pilot/requests/decide',
]);

export function createSandboxHttpHandler({ authPool } = {}) {
  return async function handleSandboxRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (method === 'GET' && path === '/api/v1/sandbox/openapi.json') {
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-correlation-id': traceId,
        });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/sandbox/'.length);
      if (!SANDBOX_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      const body = method === 'POST' ? await readJsonBody(req, 64 * 1024) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresSandbox(authPool, { route, method, body, token });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
