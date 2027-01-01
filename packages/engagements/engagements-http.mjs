import { readFileSync } from 'node:fs';
import {
  isTrustedProxyPeer,
  readJsonBody,
  resolveTraceId,
  resolveTrustedRequestOrigin,
  sendApiResponse,
  sendProblem,
} from '../platform/http-middleware.mjs';
import { isReleaseProfile } from '../platform/runtime-config.mjs';
import { postgresEngagements } from './postgres-engagements.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/engagements.json', import.meta.url), 'utf8');
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackSocket(req) {
  const remote = String(req?.socket?.remoteAddress ?? '').trim().toLowerCase();
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

function resolveSebRequestUrl(req, url, route) {
  const trustedOrigin = resolveTrustedRequestOrigin(req, { env: process.env });
  const fallbackUrl = trustedOrigin.origin
    ? `${trustedOrigin.origin}${req.url || '/'}`
    : (req.url || '/');
  const rawProxyUrl = String(req.headers['x-mf-proxy-request-url'] ?? '').trim();
  const proxyPeerAllowed = isTrustedProxyPeer(req, { env: process.env })
    || (!isReleaseProfile(process.env) && isLoopbackSocket(req));
  if (!rawProxyUrl || !proxyPeerAllowed) {
    return fallbackUrl;
  }
  try {
    const parsed = new URL(rawProxyUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallbackUrl;
    if (parsed.username || parsed.password || parsed.hash) return fallbackUrl;
    if (parsed.pathname !== `/api/proxy/engagements/${route}`) return fallbackUrl;
    if (parsed.search !== url.search) return fallbackUrl;
    const configuredOrigin = String(process.env.MANFUND_PUBLIC_ORIGIN ?? '').trim().replace(/\/+$/, '');
    const originMatchesConfigured = configuredOrigin && parsed.origin === configuredOrigin;
    const isAllowedLocalOrigin = !isReleaseProfile(process.env) && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    if (!originMatchesConfigured && !isAllowedLocalOrigin) {
      return fallbackUrl;
    }
    return parsed.toString();
  } catch {
    return fallbackUrl;
  }
}

export function createEngagementsHttpHandler({ authPool } = {}) {
  return async function handleEngagementsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (method === 'GET' && path === '/api/v1/engagements/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/engagements/'.length);
      const maxBytes = route === 'vault/assets/upload' ? 6 * 1024 * 1024 : 64 * 1024;
      const body = method === 'POST' ? await readJsonBody(req, maxBytes) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const fullRequestUrl = resolveSebRequestUrl(req, url, route);
      const [status, data, extraHeaders] = await postgresEngagements(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        headers: req.headers,
        requestUrl: fullRequestUrl,
      });
      if (Buffer.isBuffer(data) || (extraHeaders && typeof extraHeaders === 'object' && String(extraHeaders['content-type'] || '').includes('xml'))) {
        res.writeHead(status, {
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
          ...(extraHeaders || {}),
        });
        res.end(data);
        return;
      }
      if (extraHeaders && typeof extraHeaders === 'object') {
        for (const [k, v] of Object.entries(extraHeaders)) {
          res.setHeader(k, v);
        }
      }
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendProblem(res, { status: code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, code, traceId });
    }
  };
}
