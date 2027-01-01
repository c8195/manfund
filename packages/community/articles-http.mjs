import { readFileSync } from 'node:fs';
import {
  readJsonBody,
  resolveTraceId,
  sendApiResponse,
  sendProblem,
  sendPublicCacheableResponse,
} from '../platform/http-middleware.mjs';
import { M5_ARTICLE_ROUTES } from './articles.mjs';
import { postgresArticles } from './postgres-articles.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/articles.json', import.meta.url), 'utf8');

export { M5_ARTICLE_ROUTES };

export function createArticlesHttpHandler({ authPool } = {}) {
  return async function handleArticlesRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (!path.startsWith('/api/v1/articles/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      const route = path.slice('/api/v1/articles/'.length);
      if (!M5_ARTICLE_ROUTES.has(route)) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      if (method !== 'GET' && method !== 'POST') {
        return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
      }

      if (route === 'openapi.json') {
        if (method !== 'GET') {
          return sendProblem(res, { status: 405, code: 'METHOD_NOT_ALLOWED', traceId });
        }
        return sendPublicCacheableResponse(res, {
          status: 200,
          body: openApiRaw,
          contentType: 'application/json; charset=utf-8',
          traceId,
          req,
        });
      }

      const body = method === 'POST' ? await readJsonBody(req, 256 * 1024) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') {
        throw new Error('INVALID_JSON');
      }

      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data, extraHeaders] = await postgresArticles(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
      });

      if (
        typeof data === 'string' &&
        (extraHeaders?.['content-type']?.startsWith('application/rss+xml') ||
          extraHeaders?.['content-type']?.startsWith('application/atom+xml'))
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
