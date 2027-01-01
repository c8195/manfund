import { readFileSync } from 'node:fs';
import {
  readJsonBody,
  resolveTraceId,
  sendApiResponse,
  sendProblem,
  sendPublicCacheableResponse,
} from '../platform/http-middleware.mjs';
import { M6_DISCOVERY_ROUTES } from './discovery.mjs';
import { postgresDiscovery } from './postgres-discovery.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/discovery.json', import.meta.url), 'utf8');

export { M6_DISCOVERY_ROUTES };

const GET_ONLY_ROUTES = new Set([
  'openapi.json',
  'starter-packs',
  'starter-packs/detail',
  'starter-packs/qr',
  'collections',
  'collections/detail',
  'feeds/configs',
  'feeds/run',
  'search',
  'trends',
  'links/resolve',
  'og-card',
  'oembed',
  '.well-known/apple-app-site-association',
  '.well-known/assetlinks.json',
  '.well-known/atproto-did',
]);

const POST_ONLY_ROUTES = new Set([
  'starter-packs/upsert',
  'starter-packs/delete',
  'starter-packs/bulk-follow',
  'collections/upsert',
  'collections/items',
  'collections/delete',
  'feeds/configs/upsert',
  'feeds/configs/delete',
  'links/create',
  'og-card/self-sensitivity',
  'og-card/labels',
]);

export function createDiscoveryHttpHandler({ authPool } = {}) {
  return async function handleDiscoveryRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (!path.startsWith('/api/v1/discovery/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      const route = path.slice('/api/v1/discovery/'.length);
      if (!M6_DISCOVERY_ROUTES.has(route)) {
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
        return sendPublicCacheableResponse(res, {
          status: 200,
          body: openApiRaw,
          contentType: 'application/json; charset=utf-8',
          traceId,
          req,
        });
      }

      const body = method === 'POST' ? await readJsonBody(req, 128 * 1024) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') {
        throw new Error('INVALID_JSON');
      }

      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data, extraHeaders] = await postgresDiscovery(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
      });

      if (Buffer.isBuffer(data)) {
        return sendPublicCacheableResponse(res, {
          status,
          body: data,
          contentType: extraHeaders?.['content-type'] || 'application/octet-stream',
          traceId,
          req,
          extraHeaders,
        });
      }

      if (
        typeof data === 'string' &&
        (extraHeaders?.['content-type']?.startsWith('image/svg+xml') ||
          extraHeaders?.['content-type']?.startsWith('text/plain'))
      ) {
        return sendPublicCacheableResponse(res, {
          status,
          body: data,
          contentType: extraHeaders['content-type'],
          traceId,
          req,
          extraHeaders,
        });
      }

      return sendApiResponse(res, status, data, { traceId, extraHeaders, req });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
