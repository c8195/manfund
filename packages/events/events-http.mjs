import { readFileSync } from 'node:fs';
import { readJsonBody, resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { M9_EVENTS_ROUTES, postgresEvents } from './events-postgres.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/events.json', import.meta.url), 'utf8');

export { M9_EVENTS_ROUTES };

const GET_ONLY_ROUTES = new Set([
  'openapi.json',
  'list',
  'catalog-gates',
  'catalog-ingest-runs',
  'detail',
  'ics',
  'podcasts',
  'podcasts/detail',
]);

const POST_ONLY_ROUTES = new Set([
  'create',
  'rsvp',
  'alerts',
  'takedown',
  'sessions/upsert',
  'sessions/delete',
  'podcasts/upsert',
  'podcasts/ingest',
]);

function extractBearerToken(authHeader) {
  if (authHeader === undefined || authHeader === null || authHeader === '') {
    return undefined;
  }
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(String(authHeader));
  return match ? match[1] : '!invalid!';
}

export function createEventsHttpHandler({ authPool, testLoopbackTransport = null, dnsLookup = undefined, allowLoopbackHttp = undefined } = {}) {
  return async function handleEventsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    try {
      if (!path.startsWith('/api/v1/events/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      const route = path.slice('/api/v1/events/'.length);
      if (!M9_EVENTS_ROUTES.has(route)) {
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

      const body = method === 'POST' ? await readJsonBody(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = extractBearerToken(req.headers?.authorization);
      const [status, data] = await postgresEvents(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        testLoopbackTransport,
        dnsLookup,
        allowLoopbackHttp,
      });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
