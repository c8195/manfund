import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { M3_CHANNEL_ROUTES, postgresChannels } from './postgres-channels.mjs';

export { M3_CHANNEL_ROUTES };

export function createChannelsHttpHandler({ authPool } = {}) {
  return async function handleChannelsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      const route = path.slice('/api/v1/community/'.length);
      if (!M3_CHANNEL_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      const maxBytes = route === 'emojis/create' ? 96 * 1024 : 64 * 1024;
      const body = method === 'POST' ? await readJsonBody(req, maxBytes) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const rawConnId = req.headers['x-mf-connection-id'];
      const connectionId = typeof rawConnId === 'string' && rawConnId.trim()
        ? rawConnId.trim()
        : (typeof body.connectionId === 'string' ? body.connectionId : null);
      const [status, data] = await postgresChannels(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        connectionId,
      });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
