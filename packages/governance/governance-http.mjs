import { readFileSync } from 'node:fs';
import { postgresGovernance } from './postgres-governance.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/governance.json', import.meta.url), 'utf8');

function sendJson(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function readJson(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function createGovernanceHttpHandler({ authPool } = {}) {
  return async function handleGovernanceRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && path === '/api/v1/governance/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(openApiRaw);
        return;
      }
      const route = path.slice('/api/v1/governance/'.length);
      const body = method === 'POST' ? await readJson(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresGovernance(authPool, {
        route,
        method,
        body,
        token,
        params: url.searchParams,
        headers: req.headers,
        remoteIp: req.socket?.remoteAddress || '127.0.0.1',
      });
      const extraHeaders = status === 429 && data?.retryAfterSeconds ? { 'retry-after': String(data.retryAfterSeconds) } : {};
      return sendJson(res, status, data, extraHeaders);
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
        error: /^[A-Z_]+$/.test(code) ? code : 'INVALID_REQUEST',
      });
    }
  };
}
