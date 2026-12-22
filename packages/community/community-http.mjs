import { readFileSync } from 'node:fs';
import { postgresCommunity } from './postgres-community.mjs';

const openApiRaw = readFileSync(new URL('../../openapi/community.json', import.meta.url), 'utf8');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

function readJson(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let total = 0;
    req.on('data', c => { total += c.length; if (total > maxBytes) { reject(new Error('PAYLOAD_TOO_LARGE')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => { try { const r = Buffer.concat(chunks).toString('utf8'); resolve(r ? JSON.parse(r) : {}); } catch { reject(new Error('INVALID_JSON')); } });
    req.on('error', reject);
  });
}

export function createCommunityHttpHandler({ authPool } = {}) {
  return async function handleCommunityRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    try {
      if (method === 'GET' && path === '/api/v1/community/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(openApiRaw); return;
      }
      const route = path.slice('/api/v1/community/'.length);
      const body = method === 'POST' ? await readJson(req) : {};
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [status, data] = await postgresCommunity(authPool, { route, method, body, token, params: url.searchParams });
      return sendJson(res, status, data);
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      return sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: /^[A-Z_]+$/.test(code) ? code : 'INVALID_REQUEST' });
    }
  };
}
