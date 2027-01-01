import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { M4_FEED_ROUTES, postgresFeed } from './postgres-feed.mjs';

export { M4_FEED_ROUTES };

export function createFeedHttpHandler({ authPool } = {}) {
  return async function handleFeedRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      const route = path.slice('/api/v1/community/'.length);
      if (!M4_FEED_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }
      const body = method === 'POST' ? await readJsonBody(req, 96 * 1024) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresFeed(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
      });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
