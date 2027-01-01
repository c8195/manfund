import { resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { postgresSpacesBots } from './postgres-spaces-bots.mjs';
import { M9_SPACES_BOTS_ROUTES } from './spaces-bots.mjs';

export { M9_SPACES_BOTS_ROUTES };

const MAX_BODY_BYTES = 64 * 1024;

const GET_ONLY_ROUTES = new Set([
  'spaces',
  'spaces/detail',
  'bots',
  'commands',
  'oauth/apps',
  'oauth/consent/info',
  'oauth/userinfo',
]);

const POST_ONLY_ROUTES = new Set([
  'spaces/upsert',
  'spaces/join',
  'spaces/leave',
  'spaces/members/manage',
  'bots/create',
  'bots/toggle',
  'bots/rotate-token',
  'bots/post',
  'commands/upsert',
  'commands/delete',
  'commands/execute',
  'oauth/apps/upsert',
  'oauth/authorize',
  'oauth/token',
  'oauth/revoke',
]);

function readRawTextBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const rawLength = req?.headers?.['content-length'];
    const contentLength = rawLength !== undefined && rawLength !== '' ? Number(rawLength) : NaN;
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      if (typeof req.pause === 'function') req.pause();
      reject(new Error('PAYLOAD_TOO_LARGE'));
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        if (typeof req.pause === 'function') req.pause();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', err => fail(err));
  });
}

export function createSpacesBotsHttpHandler({
  authPool,
  dnsLookup,
  testLoopbackTransport,
  executeSlashRequest,
} = {}) {
  return async function handleSpacesBotsRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);

    try {
      if (!path.startsWith('/api/v1/community/')) {
        return sendProblem(res, { status: 404, code: 'NOT_FOUND', traceId });
      }
      const route = path.slice('/api/v1/community/'.length);
      if (!M9_SPACES_BOTS_ROUTES.has(route)) {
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

      let body = {};
      if (method === 'POST') {
        const rawCt = String(req.headers['content-type'] || '');
        const mediaType = rawCt.split(';')[0].trim().toLowerCase();
        const rawText = await readRawTextBody(req, MAX_BODY_BYTES);
        if (route === 'oauth/token' && mediaType === 'application/x-www-form-urlencoded') {
          const params = new URLSearchParams(rawText);
          const out = {};
          for (const [k, v] of params.entries()) {
            out[k] = v;
          }
          body = out;
        } else {
          let parsed;
          try {
            parsed = rawText ? JSON.parse(rawText) : {};
          } catch {
            throw new Error('INVALID_JSON');
          }
          if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
            throw new Error('INVALID_JSON');
          }
          body = parsed;
        }
      }

      const authHeader = String(req.headers.authorization ?? '').trim();
      const token = /^Bearer ([A-Za-z0-9._~+/-]+)$/.exec(authHeader)?.[1] ?? null;
      const botHeaderToken = /^Bot ([A-Za-z0-9._~+/-]+)$/.exec(authHeader)?.[1] ?? null;
      const xBotToken = typeof req.headers['x-bot-token'] === 'string' && req.headers['x-bot-token'].trim()
        ? req.headers['x-bot-token'].trim()
        : null;
      const botToken = botHeaderToken ?? xBotToken;

      const [status, data] = await postgresSpacesBots(authPool, {
        route,
        method,
        body,
        token,
        botToken,
        params: url.searchParams,
        dnsLookup,
        testLoopbackTransport,
        executeSlashRequest,
      });
      return sendApiResponse(res, status, data, { traceId });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      if (code === 'PAYLOAD_TOO_LARGE') {
        return sendProblem(res, {
          status: 413,
          code,
          traceId,
          extraHeaders: { connection: 'close' },
        });
      }
      return sendProblem(res, { status: 400, code, traceId });
    }
  };
}
